// 取り込み用のDB関数の結合テスト（設計書 11.3、T-10）。テスト用プロジェクトに接続する。
// テストで作る登録の file_name には目印（SEED_MARK）を付け、最後に目印の付いたものだけを削除する。
import { createHash, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServerClient } from "@/lib/supabase/server";
import { assertOnlyTestData, cleanupSeed, SEED_MARK } from "../helpers/seed";

let admin: SupabaseClient;

// 上限にかからない大きな値（上限のテスト以外で使う）
const NO_LIMIT = { perHour: 1_000_000, concurrent: 1_000_000, totalRows: 9_007_199 };

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const randomHash = () => sha256(randomBytes(32).toString("hex"));

type Created = { importId: string; storagePath: string; tokenHash: string };

/** 発行（create_import）。上限はテストごとに変えられる */
async function createImport(limits: Partial<typeof NO_LIMIT> = {}) {
  const l = { ...NO_LIMIT, ...limits };
  const tokenHash = randomHash();
  const { data, error } = await admin.rpc("create_import", {
    p_file_name: `${SEED_MARK}import-db.csv`,
    p_file_size: 100,
    p_token_hash: tokenHash,
    p_max_per_hour: l.perHour,
    p_max_concurrent: l.concurrent,
    p_max_total_rows: l.totalRows,
  });
  return { data: data ? ({ ...data, tokenHash } as Created) : null, error };
}

async function mustCreate(limits: Partial<typeof NO_LIMIT> = {}): Promise<Created> {
  const { data, error } = await createImport(limits);
  if (error || !data) throw new Error(`発行に失敗しました：${error?.message}`);
  return data;
}

const start = (c: Created, fileHash = randomHash()) =>
  admin.rpc("start_import", { p_import_id: c.importId, p_token_hash: c.tokenHash, p_file_hash: fileHash });

/** 仮置き用の行（line_no は 2 から） */
const makeRows = (count: number, amount = 1000) =>
  Array.from({ length: count }, (_, i) => ({
    line_no: i + 2,
    sale_date: "2026-01-10",
    category: "家電",
    staff: "田中",
    amount,
  }));

const stage = (id: string, rows: ReturnType<typeof makeRows>) =>
  admin.rpc("stage_sales", { p_import_id: id, p_rows: rows });

const complete = (id: string, rowCount: number, maxTotalRows = NO_LIMIT.totalRows) =>
  admin.rpc("complete_import", { p_import_id: id, p_row_count: rowCount, p_max_total_rows: maxTotalRows });

/** 発行 → 開始 → 仮置き まで進める */
async function prepareProcessing(rowCount: number, fileHash = randomHash()) {
  const c = await mustCreate();
  const s = await start(c, fileHash);
  if (s.error || !s.data.started) throw new Error(`開始に失敗しました：${s.error?.message}`);
  const st = await stage(c.importId, makeRows(rowCount));
  if (st.error) throw new Error(`仮置きに失敗しました：${st.error.message}`);
  return c;
}

async function countSales(): Promise<number> {
  const { count, error } = await admin.from("sales").select("*", { count: "exact", head: true });
  if (error || typeof count !== "number") throw new Error("sales の件数を取得できません");
  return count;
}

async function countStaging(id: string): Promise<number> {
  const { count } = await admin.from("sales_staging").select("*", { count: "exact", head: true }).eq("import_id", id);
  return count ?? -1;
}

async function statusOf(id: string): Promise<string> {
  const { data } = await admin.from("imports").select("status").eq("id", id).single();
  return data?.status;
}

/** テスト用に、日時の列を過去にずらす（期限切れの状態を作る） */
async function shiftToPast(id: string, column: string, minutes: number) {
  const past = new Date(Date.now() - minutes * 60 * 1000).toISOString();
  const { error } = await admin.from("imports").update({ [column]: past }).eq("id", id);
  if (error) throw new Error(error.message);
}

beforeAll(async () => {
  admin = createServerClient();
  await assertOnlyTestData(admin);
  await cleanupSeed(admin);
});

afterAll(async () => {
  if (admin) await cleanupSeed(admin);
});

describe("発行（create_import）", () => {
  it("保存先パスは DB が決め、状態は uploading", async () => {
    const c = await mustCreate();
    expect(c.storagePath).toBe(`imports/${c.importId}.csv`);
    expect(await statusOf(c.importId)).toBe("uploading");
    await admin.rpc("fail_import", { p_import_id: c.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
  });

  it("上限超過（1時間あたりの回数）→ PT429、何も作らない", async () => {
    // 直前のテストで1件作っているので、上限1なら必ず超える（PC と DB の時計のずれの影響を受けない）
    const { data, error } = await createImport({ perHour: 1 });
    expect(data).toBeNull();
    expect(error?.code).toBe("PT429");
    expect(error?.message).toBe("LIMIT_PER_HOUR");
  });

  it("上限超過（DB総行数）→ PT429", async () => {
    const { error } = await createImport({ totalRows: await countSales() });
    expect(error?.code).toBe("PT429");
    expect(error?.message).toBe("LIMIT_TOTAL_ROWS");
  });

  it("同時に発行しても、同時処理件数の上限を超えない", async () => {
    const { count } = await admin
      .from("imports")
      .select("*", { count: "exact", head: true })
      .in("status", ["uploading", "processing"]);
    const limit = (count ?? 0) + 2; // あと2件だけ作れる状態で、5件同時に発行する
    const results = await Promise.all(Array.from({ length: 5 }, () => createImport({ concurrent: limit })));
    const ok = results.filter((r) => r.data);
    const rejected = results.filter((r) => r.error?.code === "PT429");
    expect(ok).toHaveLength(2);
    expect(rejected).toHaveLength(3);
    for (const r of ok) {
      await admin.rpc("fail_import", { p_import_id: r.data!.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
    }
  });
});

describe("処理開始（start_import）", () => {
  it("同時に2回送っても、開始は1回だけ成立する", async () => {
    const c = await mustCreate();
    const hash = randomHash();
    const [a, b] = await Promise.all([start(c, hash), start(c, hash)]);
    expect([a.data.started, b.data.started].sort()).toEqual([false, true]);
    expect(await statusOf(c.importId)).toBe("processing");
    await admin.rpc("fail_import", { p_import_id: c.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
  });

  it("トークンが違えば PT404（登録の有無を知らせない）", async () => {
    const c = await mustCreate();
    const { error } = await admin.rpc("start_import", {
      p_import_id: c.importId,
      p_token_hash: randomHash(),
      p_file_hash: randomHash(),
    });
    expect(error?.code).toBe("PT404");
    expect(await statusOf(c.importId)).toBe("uploading");
    await admin.rpc("fail_import", { p_import_id: c.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
  });

  it("開始期限を過ぎていれば failed（START_EXPIRED）", async () => {
    const c = await mustCreate();
    await shiftToPast(c.importId, "start_deadline", 1);
    const { data } = await start(c);
    expect(data).toMatchObject({ started: false, status: "failed", reason: "START_EXPIRED" });
    expect(await statusOf(c.importId)).toBe("failed"); // 例外で取り消されずに残っている
  });
});

describe("重複登録の防止", () => {
  it("登録済みのファイルと同じ内容なら failed（DUPLICATE_FILE）", async () => {
    const hash = randomHash();
    const first = await prepareProcessing(2, hash);
    expect((await complete(first.importId, 2)).data.status).toBe("completed");

    const second = await mustCreate();
    const { data } = await start(second, hash);
    expect(data).toMatchObject({ started: false, status: "failed", reason: "DUPLICATE_FILE" });
    expect(await statusOf(second.importId)).toBe("failed"); // 例外で取り消されずに残っている
  });

  it("同じファイルを同時に開始しても、処理に進むのは1件だけ", async () => {
    const hash = randomHash();
    const imports = await Promise.all(Array.from({ length: 3 }, () => mustCreate()));
    const results = await Promise.all(imports.map((c) => start(c, hash)));
    expect(results.filter((r) => r.data?.started)).toHaveLength(1);
    expect(results.filter((r) => r.data?.reason === "DUPLICATE_FILE")).toHaveLength(2);
    for (const c of imports) {
      await admin.rpc("fail_import", { p_import_id: c.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
    }
  });
});

describe("仮置き・確定（全件成功するか、まったく反映しないか）", () => {
  it("仮置きを再送しても二重に入らない", async () => {
    const c = await prepareProcessing(3);
    const again = await stage(c.importId, makeRows(3));
    expect(again.data).toBe(0);
    expect(await countStaging(c.importId)).toBe(3);
    await admin.rpc("fail_import", { p_import_id: c.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
  });

  it("確定：全件が sales に移り、仮置きが消えて completed になる", async () => {
    const before = await countSales();
    const c = await prepareProcessing(5);
    const { data, error } = await complete(c.importId, 5);
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: "completed", rowCount: 5 });
    expect(await countSales()).toBe(before + 5);
    expect(await countStaging(c.importId)).toBe(0);
  });

  it("確定を再送しても、二重に登録されない（completed を返すだけ）", async () => {
    const c = await prepareProcessing(2);
    await complete(c.importId, 2);
    const before = await countSales();
    const again = await complete(c.importId, 2);
    expect(again.data.status).toBe("completed");
    expect(await countSales()).toBe(before);
  });

  it("件数が一致しなければ failed。sales は変わらず、仮置きも消える（T-10）", async () => {
    const before = await countSales();
    const c = await prepareProcessing(3);
    const { data } = await complete(c.importId, 4);
    expect(data).toMatchObject({ status: "failed", reason: "COUNT_MISMATCH" });
    expect(await countSales()).toBe(before);
    expect(await countStaging(c.importId)).toBe(0);
    expect(await statusOf(c.importId)).toBe("failed");
  });

  it("開始から10分を超えたら、仮置きも確定もできない（TIMEOUT）", async () => {
    const before = await countSales();
    const c = await prepareProcessing(2);
    await shiftToPast(c.importId, "processing_started_at", 11);
    expect((await stage(c.importId, makeRows(1))).error?.code).toBe("PT409");
    const { data } = await complete(c.importId, 2);
    expect(data).toMatchObject({ status: "failed", reason: "TIMEOUT" });
    expect(await countSales()).toBe(before);
    expect(await countStaging(c.importId)).toBe(0);
  });

  it("DB総行数の上限を超えるなら failed。sales は変わらない", async () => {
    const before = await countSales();
    const c = await prepareProcessing(3);
    const { data } = await complete(c.importId, 3, before + 2);
    expect(data).toMatchObject({ status: "failed", reason: "LIMIT_TOTAL_ROWS" });
    expect(await countSales()).toBe(before);
  });

  it("同時に確定しても、DB総行数の上限を超えない（片方だけ completed）", async () => {
    const before = await countSales();
    const [a, b] = await Promise.all([prepareProcessing(3), prepareProcessing(3)]);
    const results = await Promise.all([complete(a.importId, 3, before + 3), complete(b.importId, 3, before + 3)]);
    expect(results.map((r) => r.data.status).sort()).toEqual(["completed", "failed"]);
    expect(await countSales()).toBe(before + 3);
  });

  it("不正な行（金額の上限超え）を仮置きしようとすると拒否され、何も入らない", async () => {
    const c = await prepareProcessing(0);
    const { error } = await stage(c.importId, makeRows(2, 1_000_000_000));
    expect(error?.code).toBe("23514");
    expect(await countStaging(c.importId)).toBe(0);
    await admin.rpc("fail_import", { p_import_id: c.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
  });
});

describe("失敗の記録・状態の確認", () => {
  it("失敗を記録すると failed になり、エラーと総件数が残り、仮置きが消える", async () => {
    const c = await prepareProcessing(3);
    const errors = [{ lineNo: 2, reasons: ["amount が空欄です"] }];
    const { data } = await admin.rpc("fail_import", {
      p_import_id: c.importId,
      p_error_count: 150,
      p_errors: errors,
      p_error_message: "検証エラー",
    });
    expect(data).toMatchObject({ status: "failed", errorCount: 150, errors, errorMessage: "検証エラー" });
    expect(await countStaging(c.importId)).toBe(0);
  });

  it("completed は、失敗の記録でも変わらない", async () => {
    const c = await prepareProcessing(1);
    await complete(c.importId, 1);
    const { data } = await admin.rpc("fail_import", {
      p_import_id: c.importId,
      p_error_count: 1,
      p_errors: null,
      p_error_message: "変えてはいけない",
    });
    expect(data.status).toBe("completed");
    expect(await statusOf(c.importId)).toBe("completed");
  });

  it("再確認：正しいトークンなら状態を返し、違えば PT404、確認期限を過ぎれば PT410", async () => {
    const c = await prepareProcessing(1);
    await complete(c.importId, 1);
    const ok = await admin.rpc("get_import_status", { p_import_id: c.importId, p_token_hash: c.tokenHash });
    expect(ok.data).toMatchObject({ status: "completed", rowCount: 1 });

    const wrong = await admin.rpc("get_import_status", { p_import_id: c.importId, p_token_hash: randomHash() });
    expect(wrong.error?.code).toBe("PT404");

    await shiftToPast(c.importId, "check_deadline", 1);
    const expired = await admin.rpc("get_import_status", { p_import_id: c.importId, p_token_hash: c.tokenHash });
    expect(expired.error?.code).toBe("PT410");
  });
});

describe("掃除（cleanup_imports・mark_file_deleted）", () => {
  it("期限切れの uploading・processing を failed にし、仮置きを消し、削除すべきファイルを返す。completed は変えない", async () => {
    const expiredUpload = await mustCreate();
    await shiftToPast(expiredUpload.importId, "start_deadline", 1);
    const timedOut = await prepareProcessing(2);
    await shiftToPast(timedOut.importId, "processing_started_at", 11);
    const done = await prepareProcessing(1);
    await complete(done.importId, 1);
    const active = await mustCreate(); // 期限内の uploading は対象外

    const { data, error } = await admin.rpc("cleanup_imports");
    expect(error).toBeNull();
    expect(await statusOf(expiredUpload.importId)).toBe("failed");
    expect(await statusOf(timedOut.importId)).toBe("failed");
    expect(await countStaging(timedOut.importId)).toBe(0);
    expect(await statusOf(done.importId)).toBe("completed");
    expect(await statusOf(active.importId)).toBe("uploading");

    const files: string[] = data.files.map((f: { importId: string }) => f.importId);
    expect(files).toEqual(expect.arrayContaining([expiredUpload.importId, timedOut.importId, done.importId]));
    expect(files).not.toContain(active.importId);

    // ファイルを削除したことを記録すると、次の掃除では対象にならない。uploading は記録できない
    const marked = await admin.rpc("mark_file_deleted", {
      p_import_ids: [expiredUpload.importId, timedOut.importId, done.importId, active.importId],
    });
    expect(marked.data).toBe(3);
    const next = await admin.rpc("cleanup_imports");
    const nextFiles: string[] = next.data.files.map((f: { importId: string }) => f.importId);
    expect(nextFiles).not.toContain(done.importId);

    await admin.rpc("fail_import", { p_import_id: active.importId, p_error_count: 0, p_errors: null, p_error_message: "test" });
  });
});

describe("アクセス権限", () => {
  const CALLS: [string, Record<string, unknown>][] = [
    ["import_status_json", { p_import_id: "00000000-0000-0000-0000-000000000000" }],
    ["create_import", { p_file_name: "x.csv", p_file_size: 1, p_token_hash: "x", p_max_per_hour: 1, p_max_concurrent: 1, p_max_total_rows: 1 }],
    ["start_import", { p_import_id: "00000000-0000-0000-0000-000000000000", p_token_hash: "x", p_file_hash: "x" }],
    ["stage_sales", { p_import_id: "00000000-0000-0000-0000-000000000000", p_rows: [] }],
    ["fail_import", { p_import_id: "00000000-0000-0000-0000-000000000000", p_error_count: 0, p_errors: null, p_error_message: "x" }],
    ["complete_import", { p_import_id: "00000000-0000-0000-0000-000000000000", p_row_count: 1, p_max_total_rows: 1 }],
    ["get_import_status", { p_import_id: "00000000-0000-0000-0000-000000000000", p_token_hash: "x" }],
    ["cleanup_imports", {}],
    ["mark_file_deleted", { p_import_ids: [] }],
    ["get_db_stats", {}], // 工程7（0005）で追加した容量確認用の関数（T-12）
  ];

  it.each(CALLS)("公開用の鍵（anon）では %s を呼べない", async (fn, args) => {
    const url = process.env.SUPABASE_URL;
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!url || !publishableKey) throw new Error("環境変数が設定されていません");
    const publicClient = createClient(url, publishableKey, { auth: { persistSession: false } });
    const { error } = await publicClient.rpc(fn, args);
    expect(error?.code).toBe("42501");
  });
});

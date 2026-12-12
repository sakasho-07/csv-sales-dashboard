// 取り込みAPI（upload-url → Storage → import）の結合テスト。テスト用プロジェクトに接続する。
// テストで作る登録の file_name には目印（SEED_MARK）を付け、最後に目印の付いたもの（一時ファイルを含む）だけを削除する。
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { IMPORT_BUCKET } from "@/lib/import/config";
import { runCleanup } from "@/lib/import/cleanup";
import { createServerClient } from "@/lib/supabase/server";
import { assertOnlyTestData, cleanupSeed, SEED_MARK } from "../helpers/seed";
import { callDashboard, callImport, callUploadUrl, cleanupAfterImports, issue, uploadToSignedUrl } from "../helpers/import-flow";

let admin: SupabaseClient;
let publicClient: SupabaseClient;

const encode = (text: string) => new TextEncoder().encode(text);
const fileName = (label: string) => `${SEED_MARK}${label}.csv`;

// 要件定義書 9.1 のサンプル（T-01）
const SAMPLE = `sale_date,category,staff,amount
2026-01-10,家電,田中,12000
2026-01-15,家具,佐藤,8000
2026-02-01,家電,田中,15000
`;

/** 発行 → 転送 → 取り込み をまとめて行う */
async function importCsv(label: string, bytes: Uint8Array) {
  const issued = await issue(fileName(label), bytes.length);
  const uploadStatus = await uploadToSignedUrl(issued.uploadUrl, bytes);
  if (uploadStatus !== 200) throw new Error(`アップロードに失敗しました：${uploadStatus}`);
  return { issued, result: await callImport(issued.importId, issued.importToken) };
}

async function countSales(): Promise<number> {
  const { count } = await admin.from("sales").select("*", { count: "exact", head: true });
  return count ?? -1;
}

async function fileExists(path: string): Promise<boolean> {
  const { error } = await admin.storage.from(IMPORT_BUCKET).download(path);
  return !error;
}

async function importRow(id: string) {
  const { data } = await admin.from("imports").select("status, file_deleted_at").eq("id", id).single();
  return data as { status: string; file_deleted_at: string | null };
}

beforeAll(async () => {
  admin = createServerClient();
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) throw new Error("環境変数が設定されていません");
  publicClient = createClient(url, publishableKey, { auth: { persistSession: false } });
  await assertOnlyTestData(admin);
  await cleanupSeed(admin);
});

beforeEach(() => {
  // テストでは、途中で uploading のまま残る登録を作るので、同時処理件数・回数の上限を広げる
  vi.stubEnv("IMPORT_MAX_CONCURRENT", "100");
  vi.stubEnv("IMPORT_MAX_PER_HOUR", "1000");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  // 実行中の転送・取り込みが終わってから削除する。待つ上限 90秒＝詰まった通信の上限 60秒＋余裕。
  // hook の上限 120秒より短くし、確認・削除の時間を残す
  if (admin) await cleanupAfterImports(admin, 90_000);
});

describe("登録成功", () => {
  it("T-01：サンプル3行を登録すると completed になり、集計APIに反映され、一時ファイルが消える", async () => {
    const before = await countSales();
    const { issued, result } = await importCsv("api-sample", encode(SAMPLE));
    expect(result).toEqual({ status: 200, body: { status: "completed", rowCount: 3 } });
    expect(await countSales()).toBe(before + 3);

    const dashboard = await callDashboard();
    expect(dashboard.kpi).toEqual({ total: "35000", count: 3, average: "11667" });

    expect(await fileExists(issued.uploadPath)).toBe(false);
    expect((await importRow(issued.importId)).file_deleted_at).not.toBeNull();

    // 再試行：同じ importId・トークンでもう一度送っても、処理はやり直さず同じ結果を返す
    const again = await callImport(issued.importId, issued.importToken);
    expect(again).toEqual({ status: 200, body: { status: "completed", rowCount: 3 } });
    expect(await countSales()).toBe(before + 3);
  });

  it("保存先パスはサーバーが決め、クライアントの入力は使わない", async () => {
    const issued = await issue(fileName("path-check"), 10);
    expect(issued.uploadPath).toBe(`imports/${issued.importId}.csv`);
    expect(issued.uploadUrl).toContain(`/object/upload/sign/${IMPORT_BUCKET}/imports/${issued.importId}.csv`);
  });
});

describe("登録失敗・重複", () => {
  it("同じ内容のファイルは 409 で拒否され、集計は変わらない（T-06）", async () => {
    const csv = encode("sale_date,category,staff,amount\n2026-03-01,家電,田中,100\n");
    expect((await importCsv("dup-1", csv)).result.status).toBe(200);
    const before = await countSales();
    const { issued, result } = await importCsv("dup-2", csv);
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ status: "failed", message: "同じファイルが処理中または登録済みです" });
    expect(await countSales()).toBe(before);
    expect(await fileExists(issued.uploadPath)).toBe(false);
    // 再確認でも同じ 409 を返す
    expect((await callImport(issued.importId, issued.importToken)).status).toBe(409);
  });

  it("不正な行があれば 422。エラーは先頭100件と総件数、行番号付き。集計は変わらない（T-06・T-10）", async () => {
    const before = await countSales();
    const csv = `sale_date,category,staff,amount\n2026-01-10,家電,田中,100\n${"2026-01-10,家電,田中,x\n".repeat(150)}`;
    const { issued, result } = await importCsv("invalid-rows", encode(csv));
    expect(result.status).toBe(422);
    expect(result.body.status).toBe("failed");
    expect(result.body.errorCount).toBe(150);
    const errors = result.body.errors as { line: number; reasons: string[] }[];
    expect(errors).toHaveLength(100);
    expect(errors[0].line).toBe(3);
    expect(errors[0].reasons[0]).toContain("amount");
    expect(await countSales()).toBe(before);
    expect(await fileExists(issued.uploadPath)).toBe(false);
  });

  it("UTF-8 でないファイルは、行番号なしのエラー1件で 422", async () => {
    const { result } = await importCsv("not-utf8", new Uint8Array([0x82, 0xa0, 0x0a]));
    expect(result.status).toBe(422);
    expect(result.body.errorCount).toBe(1);
    expect((result.body.errors as { line: number | null }[])[0].line).toBeNull();
  });

  it("トークンが違えば 404。登録の状態は変わらない", async () => {
    const issued = await issue(fileName("wrong-token"), 10);
    const res = await callImport(issued.importId, "wrong-token");
    expect(res.status).toBe(404);
    expect((await importRow(issued.importId)).status).toBe("uploading");
  });

  it("アップロード前に import を呼ぶと 409。アップロードしてから再試行すると登録できる", async () => {
    const bytes = encode("sale_date,category,staff,amount\n2026-04-01,家具,佐藤,500\n");
    const issued = await issue(fileName("before-upload"), bytes.length);
    const early = await callImport(issued.importId, issued.importToken);
    expect(early.status).toBe(409);
    expect((early.body.error as { code: string }).code).toBe("UPLOAD_NOT_FOUND");
    expect(await uploadToSignedUrl(issued.uploadUrl, bytes)).toBe(200);
    expect((await callImport(issued.importId, issued.importToken)).status).toBe(200);
  });
});

describe("入力の確認と上限", () => {
  it("upload-url：拡張子が .csv 以外・容量の上限（10MB）超えは 400", async () => {
    expect((await callUploadUrl({ fileName: fileName("x").replace(".csv", ".xlsx"), fileSize: 10 })).status).toBe(400);
    expect((await callUploadUrl({ fileName: fileName("big"), fileSize: 10 * 1024 * 1024 + 1 })).status).toBe(400);
  });

  it("upload-url：同時処理件数の上限に達していれば 429", async () => {
    await issue(fileName("limit-1"), 10); // uploading のまま残る
    const { count } = await admin.from("imports").select("*", { count: "exact", head: true }).in("status", ["uploading", "processing"]);
    vi.stubEnv("IMPORT_MAX_CONCURRENT", String(count));
    const res = await callUploadUrl({ fileName: fileName("limit-2"), fileSize: 10 });
    expect(res.status).toBe(429);
    expect((res.body.error as { code: string }).code).toBe("LIMIT_EXCEEDED");
  });

  it("import：入力が不正なら 400", async () => {
    expect((await callImport("not-a-uuid", "t")).status).toBe(400);
  });
});

describe("Storage の安全性（T-12 の一部）", () => {
  it("署名付きURLへの転送は、秘密鍵なしでできる。ただし容量の上限（10MB）を超えるファイルは拒否される", async () => {
    const issued = await issue(fileName("oversize"), 100);
    const status = await uploadToSignedUrl(issued.uploadUrl, new Uint8Array(10 * 1024 * 1024 + 1));
    expect(status).toBeGreaterThanOrEqual(400);
    expect(await fileExists(issued.uploadPath)).toBe(false);
  });

  it("text/csv 以外の種類としては転送できない", async () => {
    const issued = await issue(fileName("mime"), 10);
    expect(await uploadToSignedUrl(issued.uploadUrl, encode("a"), "text/html")).toBeGreaterThanOrEqual(400);
  });

  it("公開用の鍵では、バケットの一覧・ファイルの取得・署名なしのアップロードができない", async () => {
    const bytes = encode("sale_date,category,staff,amount\n2026-05-01,家電,田中,1\n");
    const issued = await issue(fileName("anon-check"), bytes.length);
    expect(await uploadToSignedUrl(issued.uploadUrl, bytes)).toBe(200);

    const list = await publicClient.storage.from(IMPORT_BUCKET).list("imports");
    expect(list.data ?? []).toHaveLength(0); // RLS により何も見えない
    const download = await publicClient.storage.from(IMPORT_BUCKET).download(issued.uploadPath);
    expect(download.error).not.toBeNull();
    const upload = await publicClient.storage.from(IMPORT_BUCKET).upload(`imports/anon-${Date.now()}.csv`, bytes, { contentType: "text/csv" });
    expect(upload.error).not.toBeNull();
    // 公開用の鍵では、新しい署名付きURLも作れない
    const signed = await publicClient.storage.from(IMPORT_BUCKET).createSignedUploadUrl(`imports/anon-${Date.now()}.csv`);
    expect(signed.error).not.toBeNull();
  });
});

describe("掃除", () => {
  it("開始期限を過ぎた登録は failed になり、一時ファイルが削除される", async () => {
    const bytes = encode("sale_date,category,staff,amount\n2026-06-01,家電,田中,1\n");
    const issued = await issue(fileName("cleanup"), bytes.length);
    expect(await uploadToSignedUrl(issued.uploadUrl, bytes)).toBe(200);
    await admin
      .from("imports")
      .update({ start_deadline: new Date(Date.now() - 60_000).toISOString() })
      .eq("id", issued.importId);

    const result = await runCleanup(admin, IMPORT_BUCKET);
    expect(result.failedFiles).toBe(0);
    expect((await importRow(issued.importId)).status).toBe("failed");
    expect(await fileExists(issued.uploadPath)).toBe(false);
    // 期限切れの登録で import を呼ぶと、失敗の状態（410）を返す
    expect((await callImport(issued.importId, issued.importToken)).status).toBe(410);
  });
});

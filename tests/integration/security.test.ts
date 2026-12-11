// DB の権限・制約の結合テスト（T-12 の一部）。.env.local のテスト用プロジェクトに接続する。
// テストで作った行には目印（file_name の先頭）を付け、作った行だけを最後に削除する。
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServerClient } from "@/lib/supabase/server";

const TABLES = ["imports", "sales", "sales_staging"] as const;
const TEST_MARK = "__integration_test__";

let admin: SupabaseClient; // 秘密鍵（service_role）
let publicClient: SupabaseClient; // 公開用の鍵（anon）
const createdImportIds: string[] = [];

/** テスト用の imports の行を作る（作った id は後で削除するために記録する） */
async function insertImport(extra: Record<string, unknown> = {}) {
  const now = Date.now();
  const result = await admin
    .from("imports")
    .insert({
      file_name: `${TEST_MARK}.csv`,
      file_size: 100,
      storage_path: `${TEST_MARK}/${randomUUID()}.csv`,
      token_hash: "test",
      start_deadline: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
      check_deadline: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      ...extra,
    })
    .select("id")
    .single();
  if (result.data) createdImportIds.push(result.data.id);
  return result;
}

/** 正しい売上明細の行（import_id は後から指定する） */
const validSale = { sale_date: "2026-01-10", category: "家電", staff: "田中", amount: 12000 };

beforeAll(() => {
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error("環境変数 SUPABASE_URL または SUPABASE_PUBLISHABLE_KEY が設定されていません");
  }
  admin = createServerClient();
  publicClient = createClient(url, publishableKey, { auth: { persistSession: false } });
});

afterAll(async () => {
  if (createdImportIds.length === 0) return;
  // sales は imports を参照しているので先に消す。sales_staging は imports の削除に合わせて消える
  await admin.from("sales").delete().in("import_id", createdImportIds);
  const { error } = await admin.from("imports").delete().in("id", createdImportIds);
  if (error) throw new Error(`テストデータの削除に失敗しました：${error.message}`);
});

describe("秘密鍵（service_role）", () => {
  it.each(TABLES)("%s を読める", async (table) => {
    const { error, count } = await admin.from(table).select("*", { count: "exact", head: true });
    expect(error).toBeNull();
    // HEAD リクエストは失敗してもエラーにならない場合があるため、件数が返ることまで確かめる
    expect(typeof count).toBe("number");
  });

  it("imports・sales・sales_staging に書き込める", async () => {
    const imp = await insertImport();
    expect(imp.error).toBeNull();
    const importId = imp.data!.id;

    const sale = await admin.from("sales").insert({ import_id: importId, ...validSale });
    expect(sale.error).toBeNull();
    const staging = await admin.from("sales_staging").insert({ import_id: importId, line_no: 2, ...validSale });
    expect(staging.error).toBeNull();
  });
});

describe("公開用の鍵（anon）は、すべて拒否される", () => {
  it.each(TABLES)("%s を読めない", async (table) => {
    const { data, error } = await publicClient.from(table).select("*").limit(1);
    expect(data).toBeNull();
    expect(error?.code).toBe("42501"); // permission denied
  });

  it("imports に書き込めない", async () => {
    const { error } = await publicClient.from("imports").insert({
      file_name: `${TEST_MARK}.csv`,
      file_size: 1,
      storage_path: `${TEST_MARK}/${randomUUID()}.csv`,
      token_hash: "x",
      start_deadline: new Date().toISOString(),
      check_deadline: new Date().toISOString(),
    });
    expect(error?.code).toBe("42501");
  });

  it("sales を更新・削除できない", async () => {
    const update = await publicClient.from("sales").update({ amount: 0 }).gte("id", 0);
    expect(update.error?.code).toBe("42501");
    const del = await publicClient.from("sales").delete().gte("id", 0);
    expect(del.error?.code).toBe("42501");
  });
});

describe("制約", () => {
  let importId: string;

  beforeAll(async () => {
    const imp = await insertImport();
    if (imp.error) throw new Error(imp.error.message);
    importId = imp.data.id;
  });

  it("金額 999,999,999 は入り、1,000,000,000 と負数は拒否される", async () => {
    expect((await admin.from("sales").insert({ import_id: importId, ...validSale, amount: 999999999 })).error).toBeNull();
    for (const amount of [1000000000, -1]) {
      const { error } = await admin.from("sales").insert({ import_id: importId, ...validSale, amount });
      expect(error?.code).toBe("23514"); // check_violation
    }
  });

  it("空のカテゴリ・担当者は拒否される", async () => {
    for (const extra of [{ category: "" }, { staff: "" }]) {
      const { error } = await admin.from("sales").insert({ import_id: importId, ...validSale, ...extra });
      expect(error?.code).toBe("23514");
    }
  });

  it("実在しない日付は拒否される", async () => {
    const { error } = await admin.from("sales").insert({ import_id: importId, ...validSale, sale_date: "2026-02-30" });
    expect(error).not.toBeNull();
  });

  it("存在しない import_id の明細は拒否される", async () => {
    const { error } = await admin.from("sales").insert({ import_id: randomUUID(), ...validSale });
    expect(error?.code).toBe("23503"); // foreign_key_violation
  });

  it("状態は4つ以外を拒否する", async () => {
    const { error } = await insertImport({ status: "done" });
    expect(error?.code).toBe("23514");
  });

  it("同じファイル（ハッシュ値）は、処理中・登録済みとして2つ作れない。失敗した登録は対象外", async () => {
    const hash = randomUUID().replaceAll("-", "").padEnd(64, "0");
    expect((await insertImport({ status: "completed", file_hash: hash })).error).toBeNull();
    expect((await insertImport({ status: "processing", file_hash: hash })).error?.code).toBe("23505"); // unique_violation
    expect((await insertImport({ status: "failed", file_hash: hash })).error).toBeNull();
  });

  it("仮置きで同じ行番号は二重に入らない", async () => {
    const row = { import_id: importId, line_no: 10, ...validSale };
    expect((await admin.from("sales_staging").insert(row)).error).toBeNull();
    expect((await admin.from("sales_staging").insert(row)).error?.code).toBe("23505");
  });
});

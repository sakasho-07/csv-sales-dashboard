// 集計RPC の突合テスト（T-09 の前倒し）とアクセス権限のテスト。
// RPC の結果を、本番とロジックを共有しない検証用の集計（tests/oracle）と比べる。
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServerClient } from "@/lib/supabase/server";
import { generateCsv } from "@/scripts/generate-csv";
import { oracleAggregate, oracleParseCsv, type OracleFilter } from "../oracle/aggregate";
import { assertOnlyTestData, cleanupSeed, seedCsv } from "../helpers/seed";

let admin: SupabaseClient;

async function callRpc(filter: OracleFilter) {
  const { data, error } = await admin.rpc("get_dashboard", {
    p_start: filter.start ?? null,
    p_end: filter.end ?? null,
    p_category: filter.category ?? null,
  });
  if (error) throw new Error(`RPC の呼び出しに失敗しました：${error.message}`);
  return data;
}

// 突合する絞り込み条件（生成データは 2025-01〜2026-12、2025-08 は欠損月）
const FILTERS: [string, OracleFilter][] = [
  ["絞り込みなし", {}],
  ["開始日だけ", { start: "2025-06-15" }],
  ["終了日だけ", { end: "2026-03-10" }],
  ["期間（欠損月を含む）", { start: "2025-03-01", end: "2025-09-30" }],
  ["1日だけ（両端を含む）", { start: "2025-05-10", end: "2025-05-10" }],
  ["カテゴリ", { category: "家具" }],
  ["期間＋カテゴリ", { start: "2026-01-01", end: "2026-06-30", category: "雑貨" }],
  ["データより前から始まる期間", { start: "2024-11-01", end: "2025-02-15" }],
  ["該当0件（存在しないカテゴリ）", { category: "存在しない" }],
  ["該当0件（データより後の期間）", { start: "2027-01-01" }],
];

beforeAll(async () => {
  admin = createServerClient();
  await assertOnlyTestData(admin);
  await cleanupSeed(admin); // 前回のテストが途中で止まって残ったデータを消す（目印付きのものだけ）
});

afterAll(async () => {
  if (admin) await cleanupSeed(admin);
});

describe.each([100, 10_000])("突合：%d 行", (rowCount) => {
  const csv = generateCsv(rowCount);
  const oracleRows = oracleParseCsv(csv);

  beforeAll(async () => {
    await seedCsv(admin, csv, `rpc-${rowCount}`);
  });

  afterAll(async () => {
    await cleanupSeed(admin);
  });

  it.each(FILTERS)("%s", async (_label, filter) => {
    expect(await callRpc(filter)).toEqual(oracleAggregate(oracleRows, filter));
  });
});

describe("突合：名称の並び順（コードポイント順）", () => {
  // すべて同額にして、名称順だけで並ぶようにする
  const csv = [
    "sale_date,category,staff,amount",
    "2026-01-01,B,b,100",
    "2026-01-02,a,A,100",
    "2026-01-03,A,a,100",
    "2026-01-04,ｱ,𠮷,100",
    "2026-01-05,𠮷,ｱ,100",
    "2026-01-06,家具,佐藤,100",
    "2026-01-07,雑貨,鈴木,100",
    "2026-01-08,あ,ア,100",
  ].join("\n");

  beforeAll(async () => {
    await seedCsv(admin, csv, "rpc-collation");
  });

  afterAll(async () => {
    await cleanupSeed(admin);
  });

  it("カテゴリ別・担当者別・カテゴリ一覧の順番が一致する", async () => {
    const expected = oracleAggregate(oracleParseCsv(csv));
    expect(await callRpc({})).toEqual(expected);
    // 念のため、期待値そのものも確かめる（大文字 → 小文字 → ひらがな → 漢字 → 半角カナ → 𠮷）
    expect(expected.categories).toEqual(["A", "B", "a", "あ", "家具", "雑貨", "ｱ", "𠮷"]);
  });
});

describe("アクセス権限", () => {
  it("公開用の鍵（anon）では、集計RPCを呼べない", async () => {
    const url = process.env.SUPABASE_URL;
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!url || !publishableKey) throw new Error("環境変数が設定されていません");
    const publicClient = createClient(url, publishableKey, { auth: { persistSession: false } });
    const { data, error } = await publicClient.rpc("get_dashboard", {});
    expect(data).toBeNull();
    expect(error?.code).toBe("42501"); // permission denied
  });

  it("秘密鍵（service_role）では呼べる", async () => {
    const { error } = await admin.rpc("get_dashboard", {});
    expect(error).toBeNull();
  });
});

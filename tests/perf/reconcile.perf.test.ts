// 原票突合テスト（T-09・設計書 11.4）
// 生成した CSV（100行・1万行・10万行）を「実際の登録の流れ」（upload-url → Storage への転送 → /api/import）で取り込み、
// 本番の集計（集計API・集計RPC）の結果を、本番とロジックを共有しない検証用の集計（tests/oracle）で
// 原票 CSV から直接計算した結果と比べる。
// - 検証用の集計は、本番の CSV 解析（lib/csv）も集計 RPC も使わない（同じ誤りが両方に入るのを防ぐ）
// - 規模ごとに DB を空にしてから登録し、その CSV だけを集計対象にする
// - 登録には目印（SEED_MARK）を付け、後始末では目印の付いた登録だけを削除する
// 実行：npx vitest run --project perf --silent=false tests/perf/reconcile.perf.test.ts（テスト用プロジェクトに接続する）
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServerClient } from "@/lib/supabase/server";
import { generateCsv } from "@/scripts/generate-csv";
import { callDashboard, callImport, cleanupAfterImports, issue, uploadToSignedUrl } from "../helpers/import-flow";
import { assertOnlyTestData, cleanupSeed, SEED_MARK } from "../helpers/seed";
import { oracleAggregate, oracleParseCsv, type OracleFilter } from "../oracle/aggregate";

// 後始末で、実行中の取り込みの終了を待つ上限（hook の上限 600秒より短くする）
const CLEANUP_WAIT_MS = 300_000;

const ROW_COUNTS = [100, 10_000, 100_000];

// 突合する絞り込み条件（生成データは 2025-01〜2026-12、2025-08 は欠損月。家具＝雑貨・佐藤＝鈴木は同額）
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

let admin: SupabaseClient;

/** 本番の集計RPC を直接呼ぶ */
async function callRpc(filter: OracleFilter) {
  const { data, error } = await admin.rpc("get_dashboard", {
    p_start: filter.start ?? null,
    p_end: filter.end ?? null,
    p_category: filter.category ?? null,
  });
  if (error) throw new Error(`RPC の呼び出しに失敗しました：${error.message}`);
  return data;
}

/** 画面が使う集計API（GET /api/dashboard）を呼ぶ */
function callApi(filter: OracleFilter) {
  const params = new URLSearchParams();
  if (filter.start) params.set("start", filter.start);
  if (filter.end) params.set("end", filter.end);
  if (filter.category) params.set("category", filter.category);
  const query = params.toString();
  return callDashboard(query ? `?${query}` : "");
}

beforeAll(async () => {
  admin = createServerClient();
  await assertOnlyTestData(admin); // テスト以外のデータがあれば、消さずに止める
  await cleanupSeed(admin);
});

afterAll(async () => {
  if (admin) await cleanupAfterImports(admin, CLEANUP_WAIT_MS);
});

describe.each(ROW_COUNTS)("突合：%d 行（実際の登録の流れで取り込み）", (rowCount) => {
  const csv = generateCsv(rowCount);
  const bytes = new TextEncoder().encode(csv);
  const oracleRows = oracleParseCsv(csv); // 検証用の解析（本番の lib/csv は使わない）

  beforeAll(async () => {
    await cleanupAfterImports(admin, CLEANUP_WAIT_MS); // 前の規模のデータを消し、この CSV だけを集計対象にする
    const issued = await issue(`${SEED_MARK}reconcile-${rowCount}.csv`, bytes.length);
    expect(await uploadToSignedUrl(issued.uploadUrl, bytes)).toBe(200);
    const imported = await callImport(issued.importId, issued.importToken);
    expect(imported).toEqual({ status: 200, body: { status: "completed", rowCount } });
  });

  it("検証用の解析で、原票の全行を読めている", () => {
    expect(oracleRows).toHaveLength(rowCount);
  });

  it.each(FILTERS)("集計RPC：%s", async (_label, filter) => {
    expect(await callRpc(filter)).toEqual(oracleAggregate(oracleRows, filter));
  });

  it.each(FILTERS)("集計API：%s", async (_label, filter) => {
    expect(await callApi(filter)).toEqual(oracleAggregate(oracleRows, filter));
  });
});

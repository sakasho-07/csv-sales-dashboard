// 早期性能検証①：10万行を入れた状態で、集計RPC の時間を測る（設計書 10.3、実装計画書 工程4）
// 実行：npm run perf:rpc（テスト用プロジェクトに接続する）
// 測るのは「ローカルから RPC を呼んで結果を受け取るまでの往復時間」。ネットワークの時間を含む。
import { performance } from "node:perf_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createServerClient } from "@/lib/supabase/server";
import { generateCsv } from "@/scripts/generate-csv";
import { assertOnlyTestData, cleanupSeed, seedCsv } from "../helpers/seed";

const ROW_COUNT = 100_000;
const RUNS = 5;
const PATTERNS: [string, Record<string, string | null>][] = [
  ["全件", { p_start: null, p_end: null, p_category: null }],
  ["期間（6か月）", { p_start: "2026-01-01", p_end: "2026-06-30", p_category: null }],
  ["カテゴリ", { p_start: null, p_end: null, p_category: "家電" }],
  ["期間＋カテゴリ", { p_start: "2025-04-01", p_end: "2025-09-30", p_category: "食品" }],
];

let admin: SupabaseClient;

beforeAll(async () => {
  admin = createServerClient();
  await assertOnlyTestData(admin);
  await cleanupSeed(admin);
  const started = performance.now();
  await seedCsv(admin, generateCsv(ROW_COUNT), `perf-${ROW_COUNT}`);
  console.log(`投入：${ROW_COUNT.toLocaleString("ja-JP")} 行 / ${((performance.now() - started) / 1000).toFixed(1)} 秒`);
});

afterAll(async () => {
  if (admin) await cleanupSeed(admin);
});

it(`集計RPC：${ROW_COUNT.toLocaleString("ja-JP")} 行 × 4条件 × ${RUNS} 回`, async () => {
  const rows: Record<string, string | number>[] = [];
  for (const [label, params] of PATTERNS) {
    const times: number[] = [];
    let bytes = 0;
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now();
      const { data, error } = await admin.rpc("get_dashboard", params);
      times.push(performance.now() - started);
      if (error) throw new Error(`RPC の呼び出しに失敗しました：${error.message}`);
      bytes = JSON.stringify(data).length;
      if (label === "全件") expect(data.kpi.count).toBe(ROW_COUNT);
    }
    rows.push({
      条件: label,
      "平均(ms)": Math.round(times.reduce((a, b) => a + b, 0) / RUNS),
      "最大(ms)": Math.round(Math.max(...times)),
      "各回(ms)": times.map((t) => Math.round(t)).join(" / "),
      "応答(バイト)": bytes,
    });
  }
  console.table(rows);
});

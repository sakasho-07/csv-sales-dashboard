// 早期性能検証②：10万行の CSV を実際の流れで5回登録し、区間ごとの時間と DB 容量を測る
// 実行：npm run perf:import（テスト用プロジェクトに接続する）
// 重複登録の防止にかからないよう、乱数の種を変えて毎回違う CSV を使う
import { performance } from "node:perf_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getImportConfig } from "@/lib/import/config";
import { processImport } from "@/lib/import/process";
import { createServerClient } from "@/lib/supabase/server";
import { generateCsv } from "@/scripts/generate-csv";
import { issue, uploadToSignedUrl } from "../helpers/import-flow";
import { assertOnlyTestData, cleanupSeed, SEED_MARK } from "../helpers/seed";

const ROW_COUNT = 100_000;
const RUNS = 5;
const TARGET_TOTAL_MS = 30_000; // 暫定目標：登録処理全体30秒
const TARGET_COMPLETE_MS = 8_000; // SQL実行時間の上限8秒

let admin: SupabaseClient;

type DbStats = { database: number; sales: number; salesStaging: number; imports: number };
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

async function dbStats(): Promise<DbStats> {
  const { data, error } = await admin.rpc("get_db_stats");
  if (error) throw new Error(`get_db_stats に失敗しました：${error.message}`);
  return data;
}

beforeAll(async () => {
  admin = createServerClient();
  await assertOnlyTestData(admin);
  await cleanupSeed(admin);
});

afterAll(async () => {
  if (admin) {
    await cleanupSeed(admin);
    const after = await dbStats();
    console.log(`後始末のあと：DB全体 ${mb(after.database)}MB / sales ${mb(after.sales)}MB / sales_staging ${mb(after.salesStaging)}MB`);
  }
});

it(`取り込み：${ROW_COUNT.toLocaleString("ja-JP")} 行 × ${RUNS} 回`, async () => {
  const config = getImportConfig();
  if (!config.enabled) throw new Error("登録が無効になっています");

  const timings: Record<string, number>[] = [];
  const sizes: Record<string, string | number>[] = [];
  const initial = await dbStats();
  sizes.push({ 時点: "測定前", "DB全体(MB)": mb(initial.database), "sales(MB)": mb(initial.sales), "staging(MB)": mb(initial.salesStaging) });

  for (let run = 1; run <= RUNS; run++) {
    const bytes = new TextEncoder().encode(generateCsv(ROW_COUNT, 1000 + run));
    const t: Record<string, number> = {};
    const totalStarted = performance.now();

    let started = performance.now();
    const issued = await issue(`${SEED_MARK}perf-${run}.csv`, bytes.length);
    t["発行"] = performance.now() - started;

    started = performance.now();
    const uploadStatus = await uploadToSignedUrl(issued.uploadUrl, bytes);
    t["転送"] = performance.now() - started;
    expect(uploadStatus).toBe(200);

    const outcome = await processImport(admin, { importId: issued.importId, importToken: issued.importToken }, config.limits, {
      onTiming: (phase, ms) => {
        t[phase] = (t[phase] ?? 0) + ms;
      },
      beforeComplete: async () => {
        const s = await dbStats(); // 仮置き中（確定の直前）
        sizes.push({ 時点: `${run}回目 仮置き中`, "DB全体(MB)": mb(s.database), "sales(MB)": mb(s.sales), "staging(MB)": mb(s.salesStaging) });
      },
    });
    t["合計"] = performance.now() - totalStarted;
    // 合計には仮置き中の容量測定の時間が含まれるので差し引く
    expect(outcome.body).toEqual({ status: "completed", rowCount: ROW_COUNT });

    const s = await dbStats(); // 確定後
    sizes.push({ 時点: `${run}回目 確定後`, "DB全体(MB)": mb(s.database), "sales(MB)": mb(s.sales), "staging(MB)": mb(s.salesStaging) });
    timings.push(t);
  }

  // 区間ごとの平均・最大
  const phases = ["発行", "転送", "状態確認", "ファイル取得", "ハッシュ計算", "処理開始", "解析・検証", "仮置き", "確定", "ファイル削除", "合計"];
  const rows = phases.map((phase) => {
    const values = timings.map((t) => t[phase] ?? 0);
    return {
      区間: phase,
      "平均(ms)": Math.round(values.reduce((a, b) => a + b, 0) / values.length),
      "最大(ms)": Math.round(Math.max(...values)),
      "各回(ms)": values.map((v) => Math.round(v)).join(" / "),
    };
  });
  console.log(`取り込み ${ROW_COUNT.toLocaleString("ja-JP")} 行 × ${RUNS} 回（「合計」は発行〜ファイル削除。仮置き中の容量測定の時間を含む）`);
  console.table(rows);
  console.log("DB容量");
  console.table(sizes);

  const maxTotal = Math.max(...timings.map((t) => t["合計"]));
  const maxComplete = Math.max(...timings.map((t) => t["確定"]));
  console.log(`判定：登録全体の最大 ${Math.round(maxTotal)}ms（暫定目標 ${TARGET_TOTAL_MS}ms）、確定の最大 ${Math.round(maxComplete)}ms（上限 ${TARGET_COMPLETE_MS}ms）`);
});

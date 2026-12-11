// GET /api/dashboard の結合テスト：テスト用プロジェクトにサンプル3行を入れ、API を通した結果を確かめる。
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET } from "@/app/api/dashboard/route";
import { createServerClient } from "@/lib/supabase/server";
import { oracleAggregate, oracleParseCsv } from "../oracle/aggregate";
import { assertOnlyTestData, cleanupSeed, seedCsv } from "../helpers/seed";

// 要件定義書 9.1 のサンプル（T-01〜T-04）
const SAMPLE = `sale_date,category,staff,amount
2026-01-10,家電,田中,12000
2026-01-15,家具,佐藤,8000
2026-02-01,家電,田中,15000
`;

let admin: SupabaseClient;

async function call(query = "") {
  const res = await GET(new NextRequest(`http://localhost/api/dashboard${query}`));
  return { status: res.status, body: await res.json() };
}

beforeAll(async () => {
  admin = createServerClient();
  await assertOnlyTestData(admin);
  await cleanupSeed(admin);
  await seedCsv(admin, SAMPLE, "api-sample");
});

afterAll(async () => {
  if (admin) await cleanupSeed(admin);
});

describe("GET /api/dashboard（テスト用プロジェクト）", () => {
  it("T-01〜T-03：全件の KPI・月次・カテゴリ別・担当者別", async () => {
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body.kpi).toEqual({ total: "35000", count: 3, average: "11667" });
    expect(body.monthly).toEqual([
      { month: "2026-01", total: "20000" },
      { month: "2026-02", total: "15000" },
    ]);
    expect(body.byCategory).toEqual([
      { name: "家電", total: "27000" },
      { name: "家具", total: "8000" },
    ]);
    expect(body.byStaff).toEqual([
      { name: "田中", total: "27000" },
      { name: "佐藤", total: "8000" },
    ]);
    expect(body).toEqual(oracleAggregate(oracleParseCsv(SAMPLE)));
  });

  it("T-04：1月かつ家電 → 1件・12,000円（全KPI・グラフで一致）", async () => {
    const { status, body } = await call(`?start=2026-01-01&end=2026-01-31&category=${encodeURIComponent("家電")}`);
    expect(status).toBe(200);
    expect(body.kpi).toEqual({ total: "12000", count: 1, average: "12000" });
    expect(body.monthly).toEqual([{ month: "2026-01", total: "12000" }]);
    expect(body.byCategory).toEqual([{ name: "家電", total: "12000" }]);
    expect(body.byStaff).toEqual([{ name: "田中", total: "12000" }]);
    // カテゴリの選択肢は絞り込まない
    expect(body.categories).toEqual(["家具", "家電"]);
  });

  it("該当0件 → KPI は0、グラフは空", async () => {
    const { status, body } = await call(`?category=${encodeURIComponent("食品")}`);
    expect(status).toBe(200);
    expect(body.kpi).toEqual({ total: "0", count: 0, average: "0" });
    expect(body.monthly).toEqual([]);
    expect(body.byCategory).toEqual([]);
  });

  it("400：開始日が終了日より後", async () => {
    const { status, body } = await call("?start=2026-02-01&end=2026-01-01");
    expect(status).toBe(400);
    expect(body.error.code).toBe("INVALID_QUERY");
  });
});

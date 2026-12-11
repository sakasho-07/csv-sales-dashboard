import { describe, expect, it } from "vitest";
import { generateCsv, ROW_COUNTS } from "@/scripts/generate-csv";
import { parseAndValidateCsv } from "@/lib/csv/validate";
import { oracleAggregate, oracleParseCsv } from "./aggregate";

// 生成したCSVを、本番の検証関数（lib/csv）と検証用の集計（tests/oracle）の両方にかけて確かめる
describe("generateCsv", () => {
  it("同じ行数・同じ種からは、同じCSVができる", () => {
    expect(generateCsv(1000, 7)).toBe(generateCsv(1000, 7));
    expect(generateCsv(1000, 7)).not.toBe(generateCsv(1000, 8));
  });

  it.each(ROW_COUNTS)("%d 行：指定した行数で、本番の検証を通る", (count) => {
    const result = parseAndValidateCsv(new TextEncoder().encode(generateCsv(count)));
    if (!result.ok) throw new Error(JSON.stringify(result.errors.slice(0, 3)));
    expect(result.rows).toHaveLength(count);
  });

  it.each(ROW_COUNTS)("%d 行：集計後に 家具＝雑貨、佐藤＝鈴木 が同額になり、名称順に並ぶ", (count) => {
    const result = oracleAggregate(oracleParseCsv(generateCsv(count)));
    expect(result.kpi.count).toBe(count);

    const category = new Map(result.byCategory.map((g) => [g.name, g.total]));
    const staff = new Map(result.byStaff.map((g) => [g.name, g.total]));
    expect(category.get("家具")).toBeDefined();
    expect(category.get("家具")).toBe(category.get("雑貨"));
    expect(staff.get("佐藤")).toBeDefined();
    expect(staff.get("佐藤")).toBe(staff.get("鈴木"));

    // 同額の2つは隣り合い、名称のコードポイント順（家具 → 雑貨、佐藤 → 鈴木）になる
    const catNames = result.byCategory.map((g) => g.name);
    expect(catNames.indexOf("雑貨")).toBe(catNames.indexOf("家具") + 1);
    const staffNames = result.byStaff.map((g) => g.name);
    expect(staffNames.indexOf("鈴木")).toBe(staffNames.indexOf("佐藤") + 1);
  });

  it.each(ROW_COUNTS)("%d 行：年またぎ・欠損月（2025-08 は0円）・端の金額を含む", (count) => {
    const text = generateCsv(count);
    const result = oracleAggregate(oracleParseCsv(text));
    expect(result.dataRange).toEqual({ from: "2025-01", to: "2026-12" });
    expect(result.monthly).toHaveLength(24);
    expect(result.monthly.find((m) => m.month === "2025-08")?.total).toBe("0");
    expect(text).toContain(",0\n");
    expect(text).toContain(",999999999\n");
  });
});

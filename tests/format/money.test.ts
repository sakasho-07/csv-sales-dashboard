import { describe, expect, it } from "vitest";
import { formatCount, formatYen, toChartNumber } from "@/lib/format/money";

describe("formatYen（KPI：BigInt で桁区切り）", () => {
  it.each([
    ["0", "0円"],
    ["35000", "35,000円"],
    ["11667", "11,667円"],
    ["9007199254740993", "9,007,199,254,740,993円"], // Number では精度が落ちる値も正確に
  ])("%s → %s", (value, expected) => {
    expect(formatYen(value)).toBe(expected);
  });
});

describe("formatCount", () => {
  it("桁区切りと「件」", () => {
    expect(formatCount(100000)).toBe("100,000件");
  });
});

describe("toChartNumber（グラフ用：Number.isSafeInteger で確かめる）", () => {
  it("安全な範囲の整数は数値にする", () => {
    expect(toChartNumber("0")).toBe(0);
    expect(toChartNumber("9007199254740991")).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("安全な範囲を超える・整数でない値は null", () => {
    expect(toChartNumber("9007199254740992")).toBeNull();
    expect(toChartNumber("1.5")).toBeNull();
    expect(toChartNumber("-1")).toBeNull();
  });
});

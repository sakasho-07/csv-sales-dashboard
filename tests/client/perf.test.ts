import { describe, expect, it } from "vitest";
import { expectedMarks } from "@/lib/client/perf";

const items = (...totals: string[]) => totals.map((total) => ({ total }));

describe("expectedMarks（描画完了の判定で待つ要素の数）", () => {
  const monthly = items("100", "0", "200"); // 欠損月（0円）を含む
  const cat = items("300");
  const staff = items("250", "50");

  it("棒グラフは 0円以外の項目数", () => {
    expect(expectedMarks("bar", [monthly, cat, staff])).toEqual([2, 1, 2]);
  });

  it("折れ線は全項目数", () => {
    expect(expectedMarks("line", [monthly, cat, staff])).toEqual([3, 1, 2]);
  });

  it("全項目が 0円なら、棒は 0、折れ線は全項目数", () => {
    const zeros = [items("0", "0"), items("0"), items("0")];
    expect(expectedMarks("bar", zeros)).toEqual([0, 0, 0]);
    expect(expectedMarks("line", zeros)).toEqual([2, 1, 1]);
  });
});

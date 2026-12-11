import { describe, expect, it } from "vitest";
import { compareCodePoint, oracleAggregate, oracleParseCsv } from "./aggregate";

const HEADER = "sale_date,category,staff,amount";

// 要件定義書 9.1 のサンプル（T-01〜T-04）
const T_SAMPLE = `${HEADER}
2026-01-10,家電,田中,12000
2026-01-15,家具,佐藤,8000
2026-02-01,家電,田中,15000
`;

// 画面MOC v0.3 のサンプル22行（年またぎ、欠損月 2026-03、同額：家具＝雑貨、佐藤＝鈴木）
const MOC_SAMPLE = `${HEADER}
2025-11-05,家電,田中,32000
2025-11-18,家具,佐藤,18000
2025-11-25,雑貨,鈴木,6000
2025-12-03,家電,佐藤,45000
2025-12-12,雑貨,田中,8000
2025-12-20,家具,鈴木,22000
2026-01-10,家電,田中,12000
2026-01-15,家具,佐藤,8000
2026-01-28,雑貨,鈴木,9500
2026-02-01,家電,田中,15000
2026-02-14,雑貨,佐藤,7000
2026-02-22,家具,鈴木,26000
2026-04-02,家電,鈴木,38000
2026-04-16,家具,田中,14000
2026-04-27,雑貨,佐藤,11000
2026-05-08,家電,佐藤,29000
2026-05-19,雑貨,鈴木,12500
2026-05-30,家具,田中,9000
2026-06-04,家電,田中,21000
2026-06-13,家具,佐藤,16000
2026-06-24,雑貨,鈴木,20000
2026-06-28,雑貨,田中,39000
`;

const sample = oracleParseCsv(T_SAMPLE);
const moc = oracleParseCsv(MOC_SAMPLE);

describe("oracleAggregate：要件定義書の受入基準", () => {
  it("T-01：3件・35,000円・平均11,667円", () => {
    expect(oracleAggregate(sample).kpi).toEqual({ total: "35000", count: 3, average: "11667" });
  });

  it("T-02：2026-01 20,000円、2026-02 15,000円", () => {
    expect(oracleAggregate(sample).monthly).toEqual([
      { month: "2026-01", total: "20000" },
      { month: "2026-02", total: "15000" },
    ]);
  });

  it("T-03：家電・田中 27,000円、家具・佐藤 8,000円", () => {
    const result = oracleAggregate(sample);
    expect(result.byCategory).toEqual([
      { name: "家電", total: "27000" },
      { name: "家具", total: "8000" },
    ]);
    expect(result.byStaff).toEqual([
      { name: "田中", total: "27000" },
      { name: "佐藤", total: "8000" },
    ]);
  });

  it("T-04：1月かつ家電 → 1件・12,000円（全KPI・グラフで一致）", () => {
    const result = oracleAggregate(sample, { start: "2026-01-01", end: "2026-01-31", category: "家電" });
    expect(result.kpi).toEqual({ total: "12000", count: 1, average: "12000" });
    expect(result.monthly).toEqual([{ month: "2026-01", total: "12000" }]);
    expect(result.byCategory).toEqual([{ name: "家電", total: "12000" }]);
    expect(result.byStaff).toEqual([{ name: "田中", total: "12000" }]);
  });
});

describe("oracleAggregate：画面MOC v0.3 のサンプル", () => {
  const result = oracleAggregate(moc);

  it("KPI：418,000円・22件・平均19,000円", () => {
    expect(result.kpi).toEqual({ total: "418000", count: 22, average: "19000" });
  });

  it("月次：年またぎで、欠損月（2026-03）は0円", () => {
    expect(result.monthly).toEqual([
      { month: "2025-11", total: "56000" },
      { month: "2025-12", total: "75000" },
      { month: "2026-01", total: "29500" },
      { month: "2026-02", total: "48000" },
      { month: "2026-03", total: "0" },
      { month: "2026-04", total: "63000" },
      { month: "2026-05", total: "50500" },
      { month: "2026-06", total: "96000" },
    ]);
  });

  it("カテゴリ別：集計後に家具と雑貨が同額（113,000円）になり、名称順に並ぶ", () => {
    expect(result.byCategory).toEqual([
      { name: "家電", total: "192000" },
      { name: "家具", total: "113000" },
      { name: "雑貨", total: "113000" },
    ]);
  });

  it("担当者別：集計後に佐藤と鈴木が同額（134,000円）になり、名称順に並ぶ", () => {
    expect(result.byStaff).toEqual([
      { name: "田中", total: "150000" },
      { name: "佐藤", total: "134000" },
      { name: "鈴木", total: "134000" },
    ]);
  });

  it("カテゴリ一覧（コードポイント順）とデータ期間", () => {
    expect(result.categories).toEqual(["家具", "家電", "雑貨"]);
    expect(result.dataRange).toEqual({ from: "2025-11", to: "2026-06" });
  });
});

describe("oracleAggregate：絞り込みと表示期間", () => {
  it("開始日だけ指定 → 表示期間は開始月〜データの最新月", () => {
    const months = oracleAggregate(moc, { start: "2026-04-01" }).monthly.map((m) => m.month);
    expect(months).toEqual(["2026-04", "2026-05", "2026-06"]);
  });

  it("終了日だけ指定 → 表示期間はデータの最古月〜終了月", () => {
    const months = oracleAggregate(moc, { end: "2025-12-31" }).monthly.map((m) => m.month);
    expect(months).toEqual(["2025-11", "2025-12"]);
  });

  it("指定された境界がデータの外にあっても、境界を優先して0円の月を並べる", () => {
    const monthly = oracleAggregate(moc, { start: "2025-10-01", end: "2025-11-30" }).monthly;
    expect(monthly).toEqual([
      { month: "2025-10", total: "0" },
      { month: "2025-11", total: "56000" },
    ]);
  });

  it("期間は両端の日を含む", () => {
    expect(oracleAggregate(moc, { start: "2025-11-05", end: "2025-11-05" }).kpi.count).toBe(1);
  });

  it("該当0件 → KPIは0、グラフは空。カテゴリ一覧とデータ期間は絞り込まない", () => {
    const result = oracleAggregate(moc, { category: "食品" });
    expect(result.kpi).toEqual({ total: "0", count: 0, average: "0" });
    expect(result.monthly).toEqual([]);
    expect(result.byCategory).toEqual([]);
    expect(result.byStaff).toEqual([]);
    expect(result.categories).toEqual(["家具", "家電", "雑貨"]);
    expect(result.dataRange).toEqual({ from: "2025-11", to: "2026-06" });
  });

  it("データが1件もない → データ期間は null", () => {
    const result = oracleAggregate([]);
    expect(result.kpi.count).toBe(0);
    expect(result.dataRange).toBeNull();
  });
});

describe("oracleAggregate：計算の細部", () => {
  it("平均は四捨五入（1.5 → 2、1.4 → 1）", () => {
    const half = oracleParseCsv(`${HEADER}\n2026-01-01,a,x,1\n2026-01-01,a,x,2`);
    expect(oracleAggregate(half).kpi.average).toBe("2");
    const lower = oracleParseCsv(`${HEADER}\n2026-01-01,a,x,1\n2026-01-01,a,x,1\n2026-01-01,a,x,1\n2026-01-01,a,x,1\n2026-01-01,a,x,3`);
    expect(oracleAggregate(lower).kpi.average).toBe("1"); // 7 ÷ 5 = 1.4
  });

  it("合計が Number の安全な範囲を超えても正確に計算する", () => {
    const rows = oracleParseCsv(`${HEADER}\n${"2026-01-01,a,x,999999999\n".repeat(10_000)}`);
    expect(oracleAggregate(rows).kpi.total).toBe("9999999990000");
    const big = oracleParseCsv(`${HEADER}\n2026-01-01,a,x,9007199254740993`);
    expect(oracleAggregate(big).kpi.total).toBe("9007199254740993");
  });

  it("同額の名称順は、JS の < ではなくコードポイント順（COLLATE \"C\" と同じ）", () => {
    // U+FF71（ｱ）と U+20BB7（𠮷）：UTF-16 の順では 𠮷 が先、コードポイント順では ｱ が先
    expect(compareCodePoint("ｱ", "𠮷")).toBeLessThan(0);
    expect(["ｱ", "𠮷"].sort()).toEqual(["𠮷", "ｱ"]); // JS の既定の並べ替えとは異なる
    const rows = oracleParseCsv(`${HEADER}\n2026-01-01,𠮷,x,100\n2026-01-01,ｱ,y,100`);
    expect(oracleAggregate(rows).byCategory.map((g) => g.name)).toEqual(["ｱ", "𠮷"]);
    expect(compareCodePoint("ab", "abc")).toBeLessThan(0);
  });
});

describe("oracleParseCsv：対応範囲", () => {
  it("BOM・CRLF・空行・前後の空白・列の順番に対応する", () => {
    const rows = oracleParseCsv(`﻿amount,staff,sale_date,category\r\n\r\n 0100 ,　田中 ,2026-01-10,家電\r\n`);
    expect(rows).toEqual([{ saleDate: "2026-01-10", category: "家電", staff: "田中", amount: BigInt(100) }]);
  });

  it.each([
    ["引用符を含む", `${HEADER}\n2026-01-10,"家電",田中,1`],
    ["列数が違う", `${HEADER}\n2026-01-10,家電,田中`],
    ["ヘッダーが違う", "date,category,staff,amount\n2026-01-10,家電,田中,1"],
    ["金額が整数でない", `${HEADER}\n2026-01-10,家電,田中,1.5`],
    ["日付の形が違う", `${HEADER}\n2026/01/10,家電,田中,1`],
  ])("%s → 例外を投げる", (_label, text) => {
    expect(() => oracleParseCsv(text)).toThrow();
  });
});

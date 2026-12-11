import { describe, expect, it } from "vitest";
import { isValidDate, parseAmount, parseAndValidateCsv, validateHeader } from "@/lib/csv/validate";
import type { CsvResult } from "@/lib/csv/types";

const HEADER = "sale_date,category,staff,amount";

/** 文字列の CSV を UTF-8 のバイト列にして検証する */
const run = (text: string): CsvResult => parseAndValidateCsv(new TextEncoder().encode(text));

/** 失敗の結果であることを確かめて、中身を返す */
function expectFailure(result: CsvResult) {
  if (result.ok) throw new Error("検証エラーになるはずが、成功しました");
  return result;
}

/** 成功の結果であることを確かめて、行を返す */
function expectSuccess(result: CsvResult) {
  if (!result.ok) throw new Error(`成功するはずが、失敗しました：${JSON.stringify(result.errors)}`);
  return result.rows;
}

describe("parseAndValidateCsv：正常なCSV", () => {
  it("要件定義書のサンプル3行（T-01）を読める", () => {
    const rows = expectSuccess(
      run(`${HEADER}\n2026-01-10,家電,田中,12000\n2026-01-15,家具,佐藤,8000\n2026-02-01,家電,田中,15000\n`),
    );
    expect(rows).toEqual([
      { lineNo: 2, saleDate: "2026-01-10", category: "家電", staff: "田中", amount: 12000 },
      { lineNo: 3, saleDate: "2026-01-15", category: "家具", staff: "佐藤", amount: 8000 },
      { lineNo: 4, saleDate: "2026-02-01", category: "家電", staff: "田中", amount: 15000 },
    ]);
    expect(rows.reduce((sum, r) => sum + r.amount, 0)).toBe(35000);
  });

  it("BOM 付きでも読める", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(`${HEADER}\n2026-01-10,家電,田中,1`)]);
    expect(expectSuccess(parseAndValidateCsv(bytes))).toHaveLength(1);
  });

  it("列の順番が違っても、列名で値を対応させる", () => {
    const rows = expectSuccess(run("amount,staff,sale_date,category\n500,田中,2026-01-10,家電"));
    expect(rows[0]).toMatchObject({ saleDate: "2026-01-10", category: "家電", staff: "田中", amount: 500 });
  });

  it("値の前後の半角・全角スペースを除去する（途中の空白は残す）", () => {
    const rows = expectSuccess(run(`${HEADER}\n 2026-01-10 ,　生活 家電　, 田中 , 100 `));
    expect(rows[0]).toMatchObject({ saleDate: "2026-01-10", category: "生活 家電", staff: "田中", amount: 100 });
  });

  it("引用符付きの値（カンマ・改行を含む）を読める", () => {
    const rows = expectSuccess(run(`${HEADER}\n2026-01-10,"家電,小物","田中\n太郎",100`));
    expect(rows[0]).toMatchObject({ category: "家電,小物", staff: "田中\n太郎" });
  });

  it("空行・空白だけの行は無視し、行番号はファイル上の行番号のまま", () => {
    const rows = expectSuccess(run(`\n${HEADER}\n\n   \n2026-01-10,家電,田中,1\n\n`));
    expect(rows).toHaveLength(1);
    expect(rows[0].lineNo).toBe(5);
  });
});

describe("parseAndValidateCsv：ファイル全体のエラー", () => {
  it("UTF-8 でないファイル", () => {
    const result = expectFailure(parseAndValidateCsv(new Uint8Array([0x82, 0xa0])));
    expect(result.errors[0].lineNo).toBeNull();
    expect(result.errors[0].reasons[0]).toContain("UTF-8");
  });

  it("空のファイル", () => {
    expect(expectFailure(run("")).errors[0].reasons[0]).toContain("空");
  });

  it("ヘッダーだけでデータ行が0件", () => {
    expect(expectFailure(run(`${HEADER}\n\n`)).errors[0].reasons[0]).toContain("データ行がありません");
  });

  it("ヘッダーに問題があるときは、行の検証をしない（エラーは1件）", () => {
    const result = expectFailure(run("sale_date,category,staff\n2026-99-99,,,"));
    expect(result.errorCount).toBe(1);
    expect(result.errors[0].lineNo).toBeNull();
  });

  it("100,000行はエラーにならず、100,001行はエラーになる", () => {
    const line = "2026-01-10,家電,田中,1\n";
    expect(expectSuccess(run(HEADER + "\n" + line.repeat(100_000)))).toHaveLength(100_000);
    const over = expectFailure(run(HEADER + "\n" + line.repeat(100_001)));
    expect(over.errors[0].lineNo).toBeNull();
    expect(over.errors[0].reasons[0]).toContain("100,000");
  });
});

describe("validateHeader", () => {
  it("4列がそろっていれば、各列の位置を返す", () => {
    const result = validateHeader([" amount", "staff ", "sale_date", "category"]);
    expect(result).toEqual({ ok: true, columnIndex: { sale_date: 2, category: 3, staff: 1, amount: 0 } });
  });

  it("不足している列を示す", () => {
    const result = validateHeader(["sale_date", "category", "staff"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.join()).toContain("amount");
  });

  it("余分な列を示す", () => {
    const result = validateHeader([...HEADER.split(","), "memo"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.join()).toContain("memo");
  });

  it("重複した列を示す", () => {
    const result = validateHeader([...HEADER.split(","), "staff"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasons.join()).toContain("重複");
  });

  it("大文字・小文字を区別する", () => {
    expect(validateHeader(["Sale_Date", "category", "staff", "amount"]).ok).toBe(false);
  });
});

describe("isValidDate", () => {
  it.each([
    ["2026-01-10", true],
    ["2028-02-29", true], // うるう年
    ["2000-02-29", true], // 400で割り切れる年はうるう年
    ["2026-02-29", false], // 2026年はうるう年ではない
    ["2100-02-29", false], // 100で割り切れる年はうるう年ではない
    ["2026-04-31", false],
    ["2026-13-01", false],
    ["2026-00-10", false],
    ["2026-01-00", false],
    ["2026/01/10", false],
    ["2026-1-10", false],
    ["２０２６-01-10", false], // 全角数字
    ["", false],
  ])("%s → %s", (value, expected) => {
    expect(isValidDate(value)).toBe(expected);
  });
});

describe("parseAmount", () => {
  it.each([
    ["0", 0],
    ["12000", 12000],
    ["012000", 12000], // 先頭のゼロは許可
    ["0000", 0],
    ["999999999", 999_999_999], // 上限ちょうど
    ["000999999999", 999_999_999], // 先頭のゼロを除けば9桁
  ])("%s → %d", (value, expected) => {
    expect(parseAmount(value)).toEqual({ ok: true, amount: expected });
  });

  it.each([
    "1000000000", // 上限超え
    "99999999999999999999", // Number にすると精度が落ちる桁数
    "-1", // 符号
    "+1",
    "1.5", // 小数
    "1,000", // 桁区切り
    "１２", // 全角数字
    "1e3",
    "",
  ])("%s はエラー", (value) => {
    expect(parseAmount(value).ok).toBe(false);
  });
});

describe("parseAndValidateCsv：行ごとのエラー", () => {
  it("1行でも不正があれば全体を不採用にし、行番号と理由を返す", () => {
    const result = expectFailure(
      run(`${HEADER}\n2026-01-10,家電,田中,100\n2026-02-29,,田中,-5\n2026-01-11,家具,佐藤,1`),
    );
    expect(result.errorCount).toBe(1);
    expect(result.errors[0].lineNo).toBe(3);
    // 1行に複数の理由があっても、エラーは1件にまとめる
    expect(result.errors[0].reasons).toHaveLength(3);
  });

  it("列数がヘッダーと違う行はエラー", () => {
    const result = expectFailure(run(`${HEADER}\n2026-01-10,家電,田中\n2026-01-10,家電,田中,1,余分`));
    expect(result.errors.map((e) => e.lineNo)).toEqual([2, 3]);
    expect(result.errors[0].reasons[0]).toContain("列の数");
  });

  it("空白だけの値は空欄として扱う", () => {
    const result = expectFailure(run(`${HEADER}\n2026-01-10,　, ,1`));
    expect(result.errors[0].reasons).toEqual(["category が空欄です", "staff が空欄です"]);
  });

  it("引用符の中に改行がある行の後でも、エラーの行番号がずれない", () => {
    const result = expectFailure(run(`${HEADER}\n2026-01-10,"家電\n小物",田中,1\n2026-01-10,家電,田中,abc`));
    expect(result.errors[0].lineNo).toBe(4);
  });

  it("引用符の閉じ忘れはエラー", () => {
    const result = expectFailure(run(`${HEADER}\n2026-01-10,"家電,田中,1`));
    expect(result.errors[0].reasons[0]).toContain("引用符");
  });

  it("エラーが100件を超えるときは、先頭100件と総件数を返す", () => {
    const bad = "2026-01-10,家電,田中,x\n";
    const result = expectFailure(run(HEADER + "\n" + bad.repeat(150)));
    expect(result.errorCount).toBe(150);
    expect(result.errors).toHaveLength(100);
    expect(result.errors[0].lineNo).toBe(2);
    expect(result.errors[99].lineNo).toBe(101);
  });
});

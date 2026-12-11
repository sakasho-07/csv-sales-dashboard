// CSV の検証（要件定義書 9.1、設計書 5.5・5.6）
// サーバー側で必ず使う関数。画面（UI）や DB には依存しない。
import { decodeUtf8, parseCsvText } from "./parse";
import {
  MAX_AMOUNT,
  MAX_AMOUNT_DIGITS,
  MAX_DATA_ROWS,
  MAX_REPORTED_ERRORS,
  REQUIRED_COLUMNS,
  type ColumnName,
  type CsvError,
  type CsvRecord,
  type CsvResult,
  type SaleRow,
} from "./types";

/** 列名 → 何列目にあるか（0始まり） */
export type ColumnIndex = Record<ColumnName, number>;

/** Papa Parse のエラーコードを、利用者向けのメッセージにする */
function parseErrorMessage(code: string): string {
  switch (code) {
    case "MissingQuotes":
      return "引用符（\"）が閉じられていません";
    case "InvalidQuotes":
      return "引用符（\"）の使い方が正しくありません";
    default:
      return "CSVの形式が正しくありません";
  }
}

/** 何も書かれていない行・空白だけの行か（このような行は無視する） */
function isBlankRecord(record: CsvRecord): boolean {
  return record.fields.length === 1 && record.fields[0].trim() === "";
}

/**
 * ヘッダーを検証する。
 * - 前後の空白を除いたうえで、4列の名前と完全一致（大文字・小文字を区別）。列の順番は自由
 * - 不足・余分・重複があればエラー（ファイル全体のエラー）
 */
export function validateHeader(
  fields: string[],
): { ok: true; columnIndex: ColumnIndex } | { ok: false; reasons: string[] } {
  const names = fields.map((f) => f.trim());
  const reasons: string[] = [];

  // 重複している列
  const duplicated = names.filter((name, i) => names.indexOf(name) !== i);
  if (duplicated.length > 0) {
    reasons.push(`列名が重複しています：${[...new Set(duplicated)].join(", ")}`);
  }

  // 不足している列
  const missing = REQUIRED_COLUMNS.filter((col) => !names.includes(col));
  if (missing.length > 0) {
    reasons.push(`必須の列がありません：${missing.join(", ")}`);
  }

  // 余分な列（必須の4列以外）
  const required: readonly string[] = REQUIRED_COLUMNS;
  const extra = names.filter((name) => !required.includes(name));
  if (extra.length > 0) {
    reasons.push(`不要な列があります：${extra.map((n) => n || "（空欄）").join(", ")}`);
  }

  if (reasons.length > 0) {
    return { ok: false, reasons };
  }

  // ここまで来れば、4列がちょうど1つずつある
  const columnIndex = {} as ColumnIndex;
  for (const col of REQUIRED_COLUMNS) {
    columnIndex[col] = names.indexOf(col);
  }
  return { ok: true, columnIndex };
}

/**
 * YYYY-MM-DD（半角数字）で、実在する日付か。
 * 例：2026-02-29 は false（2026年はうるう年ではない）、2028-02-29 は true
 * ※ 日付の範囲（2000〜2099年）は保留中のため、ここでは確かめない
 */
export function isValidDate(value: string): boolean {
  // [0-9] と書くことで、全角数字を受け付けない
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;

  // うるう年：4で割り切れる年。ただし100で割り切れる年は除く。400で割り切れる年はうるう年
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1];
}

/**
 * 金額の文字列を整数に変換する。
 * - 半角数字だけを受け付ける（符号・小数点・桁区切り・全角数字は不可）
 * - 先頭のゼロは許可する（"012000" → 12000）
 * - 先に桁数を確かめてから Number に変換する（大きな値を先に変換すると精度が落ちるため）
 */
export function parseAmount(
  value: string,
): { ok: true; amount: number } | { ok: false; reason: string } {
  if (value === "") {
    return { ok: false, reason: "amount が空欄です" };
  }
  if (!/^[0-9]+$/.test(value)) {
    return { ok: false, reason: "amount は0以上の整数（半角数字のみ）で入力してください" };
  }

  // 先頭のゼロを除いた桁数で上限を判定する（"0000" は "0" とみなす）
  const digits = value.replace(/^0+/, "") || "0";
  if (digits.length > MAX_AMOUNT_DIGITS) {
    return { ok: false, reason: `amount は ${MAX_AMOUNT.toLocaleString("ja-JP")} 円以下で入力してください` };
  }

  // 9桁以下なので、Number に変換しても精度は落ちない
  return { ok: true, amount: Number(digits) };
}

/**
 * データ行を1行検証する。
 * 問題があれば理由をすべて集めて返す（1行に複数の理由があっても、エラーは1件にまとめる）。
 */
export function validateRow(
  record: CsvRecord,
  columnIndex: ColumnIndex,
  columnCount: number,
): { ok: true; row: SaleRow } | { ok: false; reasons: string[] } {
  // 引用符の閉じ忘れなど、CSVとして読めない行
  if (record.parseErrors.length > 0) {
    return { ok: false, reasons: [...new Set(record.parseErrors.map(parseErrorMessage))] };
  }

  // 列数がヘッダーと違う行は、値の対応がわからないので、ほかの検証はしない
  if (record.fields.length !== columnCount) {
    return {
      ok: false,
      reasons: [`列の数がヘッダーと一致しません（ヘッダー ${columnCount} 列、この行 ${record.fields.length} 列）`],
    };
  }

  // 前後の空白（全角スペースを含む）を除いてから検証する
  const get = (col: ColumnName) => record.fields[columnIndex[col]].trim();
  const saleDate = get("sale_date");
  const category = get("category");
  const staff = get("staff");
  const amountText = get("amount");

  const reasons: string[] = [];

  if (saleDate === "") {
    reasons.push("sale_date が空欄です");
  } else if (!isValidDate(saleDate)) {
    reasons.push("sale_date は YYYY-MM-DD 形式の実在する日付で入力してください");
  }

  if (category === "") reasons.push("category が空欄です");
  if (staff === "") reasons.push("staff が空欄です");

  const amountResult = parseAmount(amountText);
  if (!amountResult.ok) reasons.push(amountResult.reason);

  if (reasons.length > 0 || !amountResult.ok) {
    return { ok: false, reasons };
  }

  return {
    ok: true,
    row: { lineNo: record.lineNo, saleDate, category, staff, amount: amountResult.amount },
  };
}

/** ファイル全体のエラー（行番号なし）を1件だけ返す */
function fileError(reasons: string[]): CsvResult {
  return { ok: false, errors: [{ lineNo: null, reasons }], errorCount: 1 };
}

/**
 * CSV ファイル（バイト列）を解析・検証する。取り込み処理からはこの関数を呼ぶ。
 * - 1行でも不正があれば、全体を不採用にする（ok: false）
 * - エラーは行番号の小さい順に先頭100件と、不正行の総件数を返す
 */
export function parseAndValidateCsv(bytes: Uint8Array): CsvResult {
  // 1. 文字コードの確認（UTF-8 として読めるか。BOM はここで除去される）
  const text = decodeUtf8(bytes);
  if (text === null) {
    return fileError(["文字コードが UTF-8 ではありません（UTF-8 で保存し直してください）"]);
  }

  // 2. 1行ずつに分け、空行・空白だけの行を除く（行番号は元のファイルのまま）
  const records = parseCsvText(text).filter((record) => !isBlankRecord(record));

  // 3. ヘッダー（最初の空でない行）の確認
  const [headerRecord, ...dataRecords] = records;
  if (headerRecord === undefined) {
    return fileError(["ファイルが空です（ヘッダー行が必要です）"]);
  }
  if (headerRecord.parseErrors.length > 0) {
    return fileError([`ヘッダー行：${parseErrorMessage(headerRecord.parseErrors[0])}`]);
  }
  const header = validateHeader(headerRecord.fields);
  if (!header.ok) {
    return fileError(header.reasons);
  }

  // 4. データ行の件数の確認
  if (dataRecords.length === 0) {
    return fileError(["データ行がありません"]);
  }
  if (dataRecords.length > MAX_DATA_ROWS) {
    return fileError([
      `データ行が ${MAX_DATA_ROWS.toLocaleString("ja-JP")} 行を超えています（${dataRecords.length.toLocaleString("ja-JP")} 行）`,
    ]);
  }

  // 5. 各行の検証
  const rows: SaleRow[] = [];
  const errors: CsvError[] = [];
  let errorCount = 0;

  for (const record of dataRecords) {
    const result = validateRow(record, header.columnIndex, headerRecord.fields.length);
    if (result.ok) {
      rows.push(result.row);
    } else {
      errorCount++;
      // 画面に返すのは先頭100件まで。総件数は数え続ける
      if (errors.length < MAX_REPORTED_ERRORS) {
        errors.push({ lineNo: record.lineNo, reasons: result.reasons });
      }
    }
  }

  if (errorCount > 0) {
    return { ok: false, errors, errorCount };
  }
  return { ok: true, rows };
}

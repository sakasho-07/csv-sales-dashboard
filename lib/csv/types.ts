// CSV の解析・検証で使う型と定数（要件定義書 9.1、設計書 5.5・5.6）

/** 必須の4列（列の順番は自由） */
export const REQUIRED_COLUMNS = ["sale_date", "category", "staff", "amount"] as const;
export type ColumnName = (typeof REQUIRED_COLUMNS)[number];

/** 最大データ行数（確定要件） */
export const MAX_DATA_ROWS = 100_000;

/** 1明細の金額の上限（設計決定：999,999,999円） */
export const MAX_AMOUNT = 999_999_999;
/** 金額の最大桁数（先頭のゼロを除いた桁数） */
export const MAX_AMOUNT_DIGITS = 9;

/** 画面に返すエラーの最大件数（総件数は別に返す） */
export const MAX_REPORTED_ERRORS = 100;

/** Papa Parse で読んだ1行分の生データ（まだ検証していない） */
export type CsvRecord = {
  /** ファイル上の行番号（ヘッダーが1行目。引用符の中に改行があっても、行が始まる行番号） */
  lineNo: number;
  /** 各列の値（空白の除去前） */
  fields: string[];
  /** Papa Parse がこの行で見つけた構文エラーのコード（例：引用符の閉じ忘れ "MissingQuotes"） */
  parseErrors: string[];
};

/** 検証に通った1明細 */
export type SaleRow = {
  lineNo: number;
  saleDate: string; // YYYY-MM-DD
  category: string;
  staff: string;
  amount: number; // 0〜999,999,999 の整数
};

/** エラー1件。lineNo が null のものはファイル全体のエラー */
export type CsvError = {
  lineNo: number | null;
  reasons: string[];
};

/** 解析・検証の結果 */
export type CsvResult =
  | { ok: true; rows: SaleRow[] }
  | { ok: false; errors: CsvError[]; errorCount: number };

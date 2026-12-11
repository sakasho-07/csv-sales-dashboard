// 金額の表示と数値変換（設計書 8.5）
// - KPI：文字列を BigInt にして桁区切り（小数を通さないので、累積しても精度が落ちない）
// - グラフ：文字列を Number にする。Number.isSafeInteger で確かめ、範囲外なら null
// ※ tsconfig の target が ES2017 のため、BigInt のリテラル（123n）は使わない

/** "1234567" → "1,234,567円" */
export function formatYen(value: string): string {
  return `${BigInt(value).toLocaleString("ja-JP")}円`;
}

/** 3 → "3件" */
export function formatCount(value: number): string {
  return `${value.toLocaleString("ja-JP")}件`;
}

/** グラフ用の数値に変換する。0以上の整数で、安全な範囲に収まらなければ null */
export function toChartNumber(value: string): number | null {
  if (!/^[0-9]+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

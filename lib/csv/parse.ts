// CSV の解析：バイト列 → 文字列 → 行ごとの配列（設計書 5.5・5.6）
// ここでは「値が正しいか」は見ない。検証は validate.ts で行う。
import Papa from "papaparse";
import type { CsvRecord } from "./types";

/**
 * バイト列を UTF-8 として厳密に読む。
 * - UTF-8 として読めないバイトがあれば null を返す（ファイル全体のエラーにする）
 * - 先頭の BOM は TextDecoder が自動で取り除く
 */
export function decodeUtf8(bytes: Uint8Array): string | null {
  // fatal: true … 不正なバイトを「�」に置き換えず、例外を投げる
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * CSV の文字列を1行ずつ解析し、各行にファイル上の行番号を付ける。
 * 空行も1行として返す（行番号を正しく数えるため。除外は validate.ts で行う）。
 */
export function parseCsvText(text: string): CsvRecord[] {
  const records: CsvRecord[] = [];

  // 行番号の計算に使う変数
  let rowStart = 0; // 今の行が始まる文字の位置（＝1つ前の行の cursor）
  let countedUntil = 0; // 改行を数え終えた位置
  let newlineCount = 0; // countedUntil までにある改行の数

  Papa.parse<string[]>(text, {
    delimiter: ",", // 区切り文字の自動判定はしない
    skipEmptyLines: false, // 空行も受け取り、行番号を数える
    step: (result) => {
      // 改行の種類（\n または \r\n）は Papa Parse が判定したものを使う
      const linebreak = result.meta.linebreak || "\n";

      // 行の開始位置までにある改行の数を、前回の続きから数える
      let pos = text.indexOf(linebreak, countedUntil);
      while (pos !== -1 && pos < rowStart) {
        newlineCount++;
        pos = text.indexOf(linebreak, pos + linebreak.length);
      }
      countedUntil = rowStart;

      records.push({
        lineNo: newlineCount + 1,
        fields: result.data,
        parseErrors: result.errors.map((e) => e.code),
      });

      // meta.cursor は「この行の末尾（改行の直後）」の位置。次の行はここから始まる
      rowStart = result.meta.cursor;
    },
  });

  return records;
}

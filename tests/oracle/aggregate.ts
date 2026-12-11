// 突合テスト（T-09）専用の、検証用の集計処理。
// 本番の集計（DB の集計RPC）と同じ誤りを持たないよう、lib/ のコードは一切読み込まない。
// 本番のコードからこのファイルを読み込んではいけない。
//
// ■ 検証用CSV解析（oracleParseCsv）が対応する範囲
//   対応する：
//   - UTF-8 の文字列（先頭の BOM は除去する）
//   - 改行は LF または CRLF。空行・空白だけの行は無視する
//   - 最初の空でない行をヘッダーとし、4列（sale_date, category, staff, amount）が順不同で1つずつあること
//   - カンマ区切り。各値は前後の空白（全角スペースを含む。JS の trim と同じ）を除去する
//   - amount は半角数字だけ（先頭のゼロ可）。BigInt で読むので桁数の制限はない
//   - sale_date は YYYY-MM-DD の形だけを確かめる
//   対応しない（見つけたら例外を投げる）：
//   - 引用符（"）を含むCSV、列数がヘッダーと違う行、上の形に合わない値
//   確かめない：
//   - 日付が実在するか、金額の上限、行数の上限（入力の検証は本番の lib/csv の役割。
//     ここには検証済みの正しいCSVを渡す前提）

export type OracleRow = {
  saleDate: string;
  category: string;
  staff: string;
  amount: bigint;
};

export type OracleFilter = {
  start?: string; // YYYY-MM-DD（その日を含む）
  end?: string; // YYYY-MM-DD（その日を含む）
  category?: string; // 未指定は「すべて」
};

export type OracleGroup = { name: string; total: string };

/** 本番の集計RPC（設計書 6.1）と同じ形。金額は文字列 */
export type OracleResult = {
  kpi: { total: string; count: number; average: string };
  monthly: { month: string; total: string }[];
  byCategory: OracleGroup[];
  byStaff: OracleGroup[];
  categories: string[];
  dataRange: { from: string; to: string } | null;
};

const COLUMNS = ["sale_date", "category", "staff", "amount"];

/** 検証用の簡単なCSV解析（対応範囲はファイル先頭のコメントを参照） */
export function oracleParseCsv(text: string): OracleRow[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (body.includes('"')) {
    throw new Error("検証用の解析は引用符を含むCSVに対応していません");
  }

  const lines = body.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length === 0) throw new Error("ヘッダーがありません");

  const header = lines[0].split(",").map((s) => s.trim());
  if (header.length !== 4 || !COLUMNS.every((c) => header.filter((h) => h === c).length === 1)) {
    throw new Error(`ヘッダーが想定と違います：${lines[0]}`);
  }
  const at = (col: string) => header.indexOf(col);

  return lines.slice(1).map((line) => {
    const cells = line.split(",").map((s) => s.trim());
    if (cells.length !== 4) throw new Error(`列数が違います：${line}`);
    const saleDate = cells[at("sale_date")];
    const amountText = cells[at("amount")];
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(saleDate)) throw new Error(`日付の形が違います：${line}`);
    if (!/^[0-9]+$/.test(amountText)) throw new Error(`金額の形が違います：${line}`);
    return {
      saleDate,
      category: cells[at("category")],
      staff: cells[at("staff")],
      amount: BigInt(amountText),
    };
  });
}

/**
 * コードポイント順で比べる（DB の COLLATE "C" と同じ順）。
 * JS の < は UTF-16 の単位で比べるため、サロゲートペアの文字で順番が変わる。そこで1文字ずつ比べる。
 */
export function compareCodePoint(a: string, b: string): number {
  const ca = Array.from(a);
  const cb = Array.from(b);
  const len = Math.min(ca.length, cb.length);
  for (let i = 0; i < len; i++) {
    const diff = ca[i].codePointAt(0)! - cb[i].codePointAt(0)!;
    if (diff !== 0) return diff;
  }
  return ca.length - cb.length;
}

/** グループごとに合計し、合計の降順・同額は名称のコードポイント順に並べる */
function groupTotals(rows: OracleRow[], key: (row: OracleRow) => string): OracleGroup[] {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    totals.set(key(row), (totals.get(key(row)) ?? BigInt(0)) + row.amount);
  }
  return [...totals.entries()]
    .sort(([nameA, a], [nameB, b]) => (a === b ? compareCodePoint(nameA, nameB) : a > b ? -1 : 1))
    .map(([name, total]) => ({ name, total: total.toString() }));
}

/** from〜to（YYYY-MM）の全月を並べる */
function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let year = Number(from.slice(0, 4));
  let month = Number(from.slice(5, 7));
  const endKey = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7));
  while (year * 12 + month <= endKey) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return months;
}

/** 検証用の集計。allRows は登録済みの全明細 */
export function oracleAggregate(allRows: OracleRow[], filter: OracleFilter = {}): OracleResult {
  // カテゴリ一覧とデータ期間は、絞り込みと関係なく全明細から求める
  const categories = [...new Set(allRows.map((r) => r.category))].sort(compareCodePoint);
  const dates = allRows.map((r) => r.saleDate).sort(); // YYYY-MM-DD は文字列の順＝日付の順
  const dataRange =
    dates.length === 0 ? null : { from: dates[0].slice(0, 7), to: dates[dates.length - 1].slice(0, 7) };

  // 期間（両端を含む）とカテゴリの AND で絞り込む
  const rows = allRows.filter(
    (r) =>
      (filter.start === undefined || r.saleDate >= filter.start) &&
      (filter.end === undefined || r.saleDate <= filter.end) &&
      (filter.category === undefined || r.category === filter.category),
  );

  const count = rows.length;
  const total = rows.reduce((sum, r) => sum + r.amount, BigInt(0));
  // 四捨五入：(合計 × 2 + 件数) ÷ (件数 × 2) の整数部分（金額は0以上なので、これで四捨五入になる）
  const average =
    count === 0 ? BigInt(0) : (total * BigInt(2) + BigInt(count)) / (BigInt(count) * BigInt(2));

  const kpi = { total: total.toString(), count, average: average.toString() };

  // 該当0件なら、グラフは空状態
  if (count === 0) {
    return { kpi, monthly: [], byCategory: [], byStaff: [], categories, dataRange };
  }

  // 月次：表示期間は指定された境界を優先し、未指定側は登録済みデータの最古月・最新月
  const fromMonth = (filter.start ?? dates[0]).slice(0, 7);
  const toMonth = (filter.end ?? dates[dates.length - 1]).slice(0, 7);
  const monthTotals = new Map<string, bigint>();
  for (const r of rows) {
    const m = r.saleDate.slice(0, 7);
    monthTotals.set(m, (monthTotals.get(m) ?? BigInt(0)) + r.amount);
  }
  const monthly = monthsBetween(fromMonth, toMonth).map((month) => ({
    month,
    total: (monthTotals.get(month) ?? BigInt(0)).toString(),
  }));

  return {
    kpi,
    monthly,
    byCategory: groupTotals(rows, (r) => r.category),
    byStaff: groupTotals(rows, (r) => r.staff),
    categories,
    dataRange,
  };
}

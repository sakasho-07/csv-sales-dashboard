// 架空の売上CSVを作るスクリプト（性能測定・突合テスト用）
// 実行：node scripts/generate-csv.ts  → test-data/sales-100.csv, sales-10000.csv, sales-100000.csv
//
// 作るデータの特徴
// - 期間は 2025-01〜2026-12（年またぎ）。2025-08 は売上なし（欠損月）
// - 「家具」の行には必ず同じ日付・金額の「雑貨」の行を、「佐藤」の行には「鈴木」の行を対にして作る。
//   そのため、集計後の合計は 家具＝雑貨、佐藤＝鈴木 で必ず同額になる（同額のときの名称順の確認用）
// - 金額の端の値（0円・999,999,999円）を先頭に含める
// - 同じ行数・同じ種からは、必ず同じ内容になる
import { mkdirSync, writeFileSync } from "node:fs";

export const DEFAULT_SEED = 23;
export const ROW_COUNTS = [100, 10_000, 100_000];

const HEADER = "sale_date,category,staff,amount";
const MAIN_CATEGORIES = ["家電", "家具", "食品", "衣料"]; // 「雑貨」は「家具」の対としてだけ出す
const MAIN_STAFF = ["田中", "佐藤", "高橋", "伊藤"]; // 「鈴木」は「佐藤」の対としてだけ出す
const MISSING_MONTH = "2025-08";

/** 種から同じ乱数列を作る（mulberry32）。0以上1未満の数を返す */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 2025-01〜2026-12 のうち、欠損月を除いた月の一覧 */
function targetMonths(): string[] {
  const months: string[] = [];
  for (const year of [2025, 2026]) {
    for (let m = 1; m <= 12; m++) {
      const month = `${year}-${String(m).padStart(2, "0")}`;
      if (month !== MISSING_MONTH) months.push(month);
    }
  }
  return months;
}

function daysInMonth(month: string): number {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return new Date(Date.UTC(year, m, 0)).getUTCDate(); // 翌月の0日＝その月の末日
}

/** 架空の売上CSVを作る（rowCount はデータ行の数） */
export function generateCsv(rowCount: number, seed: number = DEFAULT_SEED): string {
  const random = createRandom(seed);
  const pick = <T,>(list: T[]): T => list[Math.floor(random() * list.length)];
  const months = targetMonths();

  // 端の値の行（対を作らないカテゴリ・担当者にする）
  const lines: string[] = [
    "2025-01-01,家電,田中,0",
    "2026-12-31,食品,高橋,999999999",
  ].slice(0, rowCount);

  while (lines.length < rowCount) {
    const month = pick(months);
    const day = 1 + Math.floor(random() * daysInMonth(month));
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const amount = Math.floor(random() * 1000) * 100; // 0〜99,900円（100円単位）
    let category = pick(MAIN_CATEGORIES);
    let staff = pick(MAIN_STAFF);
    const needsPair = category === "家具" || staff === "佐藤";

    if (needsPair && lines.length + 2 > rowCount) {
      // 残り1行で対を作れないときは、対の要らない組み合わせにする
      category = "家電";
      staff = "田中";
    }

    lines.push(`${date},${category},${staff},${amount}`);
    if (category === "家具" || staff === "佐藤") {
      const pairCategory = category === "家具" ? "雑貨" : category;
      const pairStaff = staff === "佐藤" ? "鈴木" : staff;
      lines.push(`${date},${pairCategory},${pairStaff},${amount}`);
    }
  }

  return `${HEADER}\n${lines.join("\n")}\n`;
}

// node scripts/generate-csv.ts で直接実行したときだけ、ファイルに書き出す
if (import.meta.main) {
  const outDir = "test-data";
  mkdirSync(outDir, { recursive: true });
  for (const count of ROW_COUNTS) {
    const path = `${outDir}/sales-${count}.csv`;
    writeFileSync(path, generateCsv(count));
    console.log(`作成しました：${path}（${count.toLocaleString("ja-JP")} 行）`);
  }
}

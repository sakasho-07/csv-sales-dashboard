// 性能測定用のしかけ（工程9・設計書11.6）。NEXT_PUBLIC_PERF=1 でビルドしたときだけ動き、それ以外は何もしない
// - 開始：performance.now()
// - 終了：画面の更新後、描画フレームごとに3グラフを確かめ、棒・点の数がデータ件数と一致し、
//   さらに1フレームの間グラフ内の変化（アニメーションを含む）がなかった時点を「描画完了」とする
// - 結果は localStorage に保存する（ページを再読み込みしても消えない）。DevTools で copy(window.__perf) で取り出す
import type { ChartMode } from "@/components/Charts";

const ENABLED = process.env.NEXT_PUBLIC_PERF === "1";
const STORAGE_KEY = "perf-log";
const TIMEOUT_MS = 60_000;

export type PerfEntry = {
  name: string;
  ms: number; // 開始から描画完了まで
  at: string; // 記録した日時
  splits: Record<string, number>; // 開始からの経過時間（区間の内訳）
  apiCalls: number; // 測定中に /api/dashboard を呼んだ回数
  check: string; // 描画完了の確認内容（または失敗の理由）
};

type Running = { name: string; t0: number; splits: Record<string, number>; apiAtStart: number };

/**
 * 描画完了の判定で待つ要素の数（月次・カテゴリ別・担当者別）。
 * Recharts は 0円の棒（高さ0）の要素を作らないため、棒グラフは 0円以外の項目数、折れ線は全項目数（点の数）にする
 */
export function expectedMarks(mode: ChartMode, lists: { total: string }[][]): [number, number, number] {
  const n = (items: { total: string }[]) => (mode === "bar" ? items.filter((i) => i.total !== "0").length : items.length);
  return [n(lists[0]), n(lists[1]), n(lists[2])];
}

let running: Running | null = null;
let apiCalls = 0;

function readLog(): PerfEntry[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as PerfEntry[];
  } catch {
    return [];
  }
}

function save(entry: PerfEntry) {
  const log = readLog();
  log.push(entry);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(log));
  console.log(`[perf] ${entry.name}: ${entry.ms.toFixed(1)} ms`, entry);
}

if (ENABLED && typeof window !== "undefined") {
  Object.defineProperty(window, "__perf", { get: readLog, configurable: true });
  Object.assign(window, { __perfClear: () => localStorage.removeItem(STORAGE_KEY) });
}

export const perf = {
  enabled: ENABLED,

  /** 測定を始める（実行中の測定は捨てる） */
  begin(name: string) {
    if (!ENABLED) return;
    running = { name, t0: performance.now(), splits: {}, apiAtStart: apiCalls };
  },

  /** 実行中の測定がなければ始める（初回表示用。登録後の再取得では、登録の測定を続ける） */
  beginIfIdle(name: string) {
    if (ENABLED && running === null) perf.begin(name);
  },

  /** 区間の時刻を記録する */
  split(label: string) {
    if (ENABLED && running) running.splits[label] = performance.now() - running.t0;
  },

  /** /api/dashboard を呼んだことを数える */
  countApi() {
    if (ENABLED) apiCalls++;
  },

  /** 登録成功の表示が描画されたら、途中経過として記録する（測定は続ける） */
  recordSplitAfterPaint(entryName: string) {
    if (!ENABLED || !running) return;
    const r = running;
    requestAnimationFrame(() => {
      const ms = performance.now() - r.t0;
      r.splits[entryName] = ms;
      save({ name: entryName, ms, at: new Date().toISOString(), splits: { ...r.splits }, apiCalls: apiCalls - r.apiAtStart, check: "requestAnimationFrame（登録結果の表示）" });
    });
  },

  /** 測定を止める（エラー時など） */
  abort(reason: string) {
    if (!ENABLED || !running) return;
    const r = running;
    running = null;
    save({ name: r.name, ms: performance.now() - r.t0, at: new Date().toISOString(), splits: r.splits, apiCalls: apiCalls - r.apiAtStart, check: `中止：${reason}` });
  },

  /** 3グラフの描画完了を待って、測定を終える。画面の更新（commit）後に呼ぶ */
  endWhenChartsRendered(expected: { mode: ChartMode; counts: [number, number, number] }) {
    if (!ENABLED || !running) return;
    const r = running;
    const root = document.querySelector("[data-perf-charts]");
    let mutated = true;
    const observer = root ? new MutationObserver(() => (mutated = true)) : null;
    observer?.observe(root!, { subtree: true, childList: true, attributes: true, characterData: true });

    const finish = (check: string) => {
      observer?.disconnect();
      if (running !== r) return; // 別の測定が始まった
      running = null;
      save({ name: r.name, ms: performance.now() - r.t0, at: new Date().toISOString(), splits: r.splits, apiCalls: apiCalls - r.apiAtStart, check });
    };

    const tick = () => {
      if (running !== r) return observer?.disconnect();
      if (performance.now() - r.t0 > TIMEOUT_MS) return finish("中止：時間切れ");
      const status = checkCharts(expected);
      // 棒・点がそろい、直前のフレームから変化がなければ描画完了
      if (status.ok && !mutated) return finish(status.detail);
      mutated = false;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  },
};

/** 3グラフの描画状態を確かめる。棒（または点）の数がデータ件数と一致し、反対の形式の要素がないこと */
function checkCharts({ mode, counts }: { mode: ChartMode; counts: [number, number, number] }) {
  const boxes = Array.from(document.querySelectorAll<HTMLElement>("[data-perf-chart]"));
  if (boxes.length !== 3) return { ok: false, detail: "" };
  const found: number[] = [];
  for (const box of boxes) {
    const svg = box.querySelector("svg.recharts-surface");
    if (!svg || svg.getBoundingClientRect().width === 0) return { ok: false, detail: "" };
    const bars = box.querySelectorAll(".recharts-bar-rectangle").length;
    const dots = box.querySelectorAll(".recharts-line-dot").length;
    const curve = box.querySelector(".recharts-line-curve")?.getAttribute("d") ?? "";
    const n = mode === "bar" ? bars : dots;
    if (mode === "bar" ? dots > 0 : bars > 0 || curve === "") return { ok: false, detail: "" };
    found.push(n);
  }
  if (found.some((n, i) => n !== counts[i])) return { ok: false, detail: "" };
  return { ok: true, detail: `${mode === "bar" ? "棒" : "折れ線の点"} ${found.join("/")}（月次/カテゴリ/担当者）・1フレーム変化なし` };
}

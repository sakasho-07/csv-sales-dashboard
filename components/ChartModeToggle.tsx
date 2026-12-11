"use client";
// グラフ形式（棒／折れ線）の一括切替。3グラフ共通で1組
import type { ChartMode } from "./Charts";

export function ChartModeToggle({ mode, onChange }: { mode: ChartMode; onChange: (mode: ChartMode) => void }) {
  const button = (value: ChartMode, label: string) => (
    <button
      onClick={() => onChange(value)}
      aria-pressed={mode === value}
      className={`rounded border px-4 py-2 ${mode === value ? "border-teal-700 bg-teal-700 text-white" : "border-slate-300 bg-white"}`}
    >
      {label}
    </button>
  );
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-bold">グラフ形式（3グラフ共通）</h2>
      <div className="flex gap-2">
        {button("bar", "棒グラフ")}
        {button("line", "折れ線")}
      </div>
    </section>
  );
}

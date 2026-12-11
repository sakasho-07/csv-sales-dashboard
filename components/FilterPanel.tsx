"use client";
// 絞り込み条件：開始日・終了日・カテゴリ（選択肢は登録済みの全データから）・リセット
export type Filter = { start: string; end: string; category: string };

export function FilterPanel({
  filter,
  categories,
  rangeError,
  onChange,
  onReset,
}: {
  filter: Filter;
  categories: string[];
  rangeError: boolean;
  onChange: (filter: Filter) => void;
  onReset: () => void;
}) {
  const input = "rounded border border-slate-300 p-2 text-sm";
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-3 font-bold">集計条件</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-slate-600">
          開始日
          <input type="date" value={filter.start} onChange={(e) => onChange({ ...filter, start: e.target.value })} className={input} />
        </label>
        <label className="grid gap-1 text-xs text-slate-600">
          終了日
          <input type="date" value={filter.end} onChange={(e) => onChange({ ...filter, end: e.target.value })} className={input} />
        </label>
        <label className="grid gap-1 text-xs text-slate-600">
          カテゴリ
          <select value={filter.category} onChange={(e) => onChange({ ...filter, category: e.target.value })} className={input}>
            <option value="">すべて</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <button onClick={onReset} className="rounded border border-slate-300 px-4 py-2">
          リセット
        </button>
      </div>
      {rangeError && (
        <p role="alert" className="mt-3 rounded border border-red-200 bg-red-50 p-3 text-red-700">
          開始日は終了日以前の日付を指定してください。
        </p>
      )}
    </section>
  );
}

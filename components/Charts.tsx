"use client";
// 月次・カテゴリ別・担当者別のグラフ（Recharts）。mode で3つを一括して棒／折れ線に切り替える
// 値は Number.isSafeInteger で確かめてから使う。ツールチップの金額は元の文字列から表示する（設計書 8.5）
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { DashboardData } from "@/lib/dashboard/query";
import { formatYen, toChartNumber } from "@/lib/format/money";

export type ChartMode = "bar" | "line";

type Point = { label: string; value: number; raw: string };

/** グラフ用のデータにする。安全な範囲に収まらない値があれば null */
function toPoints(items: { label: string; total: string }[]): Point[] | null {
  const points: Point[] = [];
  for (const item of items) {
    const value = toChartNumber(item.total);
    if (value === null) return null;
    points.push({ label: item.label, value, raw: item.total });
  }
  return points;
}

const COLOR = "#176b72";
const yTick = (v: number) => (v >= 10_000 ? `${(v / 10_000).toLocaleString("ja-JP")}万` : v.toLocaleString("ja-JP"));

function ChartBox({ title, items, mode }: { title: string; items: { label: string; total: string }[]; mode: ChartMode }) {
  const points = toPoints(items);
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5" data-perf-chart>
      <h2 className="mb-3 font-bold">{title}</h2>
      {points === null ? (
        <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-red-700">
          金額が大きすぎるため、グラフを表示できません。
        </p>
      ) : (
        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {mode === "bar" ? (
              <BarChart data={points} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={yTick} tick={{ fontSize: 12 }} width={56} />
                <Tooltip content={<PointTooltip />} />
                <Bar dataKey="value" fill={COLOR} isAnimationActive={false} />
              </BarChart>
            ) : (
              <LineChart data={points} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tickFormatter={yTick} tick={{ fontSize: 12 }} width={56} />
                <Tooltip content={<PointTooltip />} />
                <Line dataKey="value" stroke={COLOR} strokeWidth={2} dot isAnimationActive={false} />
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

/** ツールチップ：金額は元の文字列（BigInt で整形）から表示する */
function PointTooltip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded border border-slate-200 bg-white px-3 py-2 text-sm shadow">
      <div className="text-slate-600">{p.label}</div>
      <div className="font-bold">{formatYen(p.raw)}</div>
    </div>
  );
}

export function Charts({ data, mode }: { data: DashboardData; mode: ChartMode }) {
  return (
    <div className="flex flex-col gap-4" data-perf-charts>
      <ChartBox title="月次売上推移" items={data.monthly.map((m) => ({ label: m.month, total: m.total }))} mode={mode} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <ChartBox title="カテゴリ別売上" items={data.byCategory.map((g) => ({ label: g.name, total: g.total }))} mode={mode} />
        <ChartBox title="担当者別売上" items={data.byStaff.map((g) => ({ label: g.name, total: g.total }))} mode={mode} />
      </div>
    </div>
  );
}

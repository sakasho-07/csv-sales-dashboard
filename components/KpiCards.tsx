"use client";
// KPI：総売上・売上明細件数・平均明細金額（kpi が null のときは「—」）
import type { DashboardData } from "@/lib/dashboard/query";
import { formatCount, formatYen } from "@/lib/format/money";

export function KpiCards({ kpi }: { kpi: DashboardData["kpi"] | null }) {
  const items = [
    { label: "総売上", value: kpi ? formatYen(kpi.total) : "—" },
    { label: "売上明細件数", value: kpi ? formatCount(kpi.count) : "—" },
    { label: "平均明細金額", value: kpi ? formatYen(kpi.average) : "—" },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="rounded-xl border border-slate-200 bg-white p-5">
          <span className="text-sm text-slate-600">{item.label}</span>
          <div className="mt-2 text-2xl font-bold" data-testid={`kpi-${item.label}`}>
            {item.value}
          </div>
        </div>
      ))}
    </div>
  );
}

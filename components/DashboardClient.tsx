"use client";
// ダッシュボードの状態を持ち、API を呼ぶ（設計書 8.1〜8.4）
// - 登録状態と集計状態は別々に持つ（片方の失敗がもう片方の表示を壊さない）
// - 絞り込みの古い応答は捨てる（createLatestRequest）
// - グラフ形式の切替は描き直すだけで、API は呼ばない
import { useCallback, useEffect, useState } from "react";
import type { DashboardData } from "@/lib/dashboard/query";
import { createLatestRequest } from "@/lib/client/latest";
import { expectedMarks, perf } from "@/lib/client/perf";
import { Charts, type ChartMode } from "./Charts";
import { ChartModeToggle } from "./ChartModeToggle";
import { FilterPanel, type Filter } from "./FilterPanel";
import { KpiCards } from "./KpiCards";
import { UploadPanel } from "./UploadPanel";

type DashState =
  | { status: "loading"; data: DashboardData | null }
  | { status: "ready"; data: DashboardData }
  | { status: "error"; data: DashboardData | null; message: string };

const EMPTY_FILTER: Filter = { start: "", end: "", category: "" };

/** 集計取得のエラーメッセージ。fetch 自体の失敗（TypeError）は通信エラーとし、ブラウザの英語のメッセージは出さない */
function fetchErrorMessage(error: unknown): string {
  if (error instanceof TypeError) return "通信エラーのため集計結果を取得できませんでした";
  return error instanceof Error ? error.message : "集計結果を取得できませんでした";
}

/** registrationNotice：登録できないときの理由（閲覧専用モードなど）。登録できるなら null */
export function DashboardClient({ registrationNotice }: { registrationNotice: string | null }) {
  const [filter, setFilter] = useState<Filter>(EMPTY_FILTER);
  const [chartMode, setChartMode] = useState<ChartMode>("bar");
  const [dash, setDash] = useState<DashState>({ status: "loading", data: null });
  const [reloadKey, setReloadKey] = useState(0); // 登録成功・再試行で集計を取り直すためのきっかけ
  const [latest] = useState(createLatestRequest);

  // 開始日が終了日より後なら、API を呼ばずにエラーを表示する
  const rangeError = filter.start !== "" && filter.end !== "" && filter.start > filter.end;

  const load = useCallback(
    async (f: Filter) => {
      const params = new URLSearchParams();
      if (f.start) params.set("start", f.start);
      if (f.end) params.set("end", f.end);
      if (f.category) params.set("category", f.category);

      perf.beginIfIdle("集計表示"); // 測定用（NEXT_PUBLIC_PERF=1 のときだけ動く）
      setDash((prev) => ({ status: "loading", data: prev.data }));
      try {
        const result = await latest.run(async (signal) => {
          perf.countApi();
          const res = await fetch(`/api/dashboard?${params}`, { signal, cache: "no-store" });
          const body = await res.json();
          if (!res.ok) throw new Error(body?.error?.message ?? "集計結果を取得できませんでした");
          return body as DashboardData;
        });
        if (result.stale) return; // 新しい条件のリクエストがあるので、この応答は捨てる
        perf.split("API応答");
        setDash({ status: "ready", data: result.value });
      } catch (error) {
        setDash((prev) => ({ status: "error", data: prev.data, message: fetchErrorMessage(error) }));
      }
    },
    [latest],
  );

  useEffect(() => {
    if (rangeError) {
      latest.cancel(); // 実行中のリクエストの応答で上書きしない
      return;
    }
    // 絞り込み条件が変わったら、外部（API）から取得し直す
    void load(filter);
  }, [filter, rangeError, reloadKey, load, latest]);

  // 測定用：画面の更新後に、3グラフの描画完了を待って測定を終える
  useEffect(() => {
    if (!perf.enabled) return;
    if (dash.status === "error") return perf.abort("集計の取得に失敗");
    if (dash.status !== "ready") return;
    const d = dash.data;
    if (d.kpi.count === 0) return perf.abort("データなし");
    perf.endWhenChartsRendered({ mode: chartMode, counts: expectedMarks(chartMode, [d.monthly, d.byCategory, d.byStaff]) });
  }, [dash, chartMode]);

  const data = dash.data;
  const showData = !rangeError && dash.status === "ready";
  const isEmpty = showData && data !== null && data.kpi.count === 0;

  return (
    <div className="flex flex-col gap-4">
      <UploadPanel disabledReason={registrationNotice} onRegistered={() => setReloadKey((k) => k + 1)} />

      <FilterPanel
        filter={filter}
        categories={data?.categories ?? []}
        rangeError={rangeError}
        onChange={(f) => {
          perf.begin("絞り込み");
          setFilter(f);
        }}
        onReset={() => setFilter(EMPTY_FILTER)}
      />

      <KpiCards kpi={showData ? data!.kpi : null} />

      <ChartModeToggle
        mode={chartMode}
        onChange={(m) => {
          perf.begin("グラフ切替");
          setChartMode(m);
        }}
      />

      {/* 集計の状態（読み込み中・取得失敗・空状態） */}
      {!rangeError && dash.status === "loading" && (
        <p role="status" className="rounded border border-blue-200 bg-blue-50 p-3 text-blue-700">
          集計結果を読み込んでいます…
        </p>
      )}
      {!rangeError && dash.status === "error" && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-red-700">
          {dash.message}
          <button className="ml-3 rounded border border-red-300 bg-white px-3 py-1" onClick={() => setReloadKey((k) => k + 1)}>
            再試行
          </button>
        </p>
      )}
      {isEmpty && (
        <p role="status" className="rounded border border-amber-200 bg-amber-50 p-3 text-amber-800">
          {data!.dataRange === null ? "登録済みのデータがありません" : "条件に該当するデータがありません"}
        </p>
      )}

      {showData && !isEmpty && <Charts data={data!} mode={chartMode} />}
    </div>
  );
}

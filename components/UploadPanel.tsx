"use client";
// CSV の選択と登録。結果（成功・失敗・処理中・エラー）と、不正行の一覧（先頭100件と総件数）を表示する
import { useEffect, useState } from "react";
import { perf } from "@/lib/client/perf";
import { recheckImport, registerCsv, type ImportResult, type RetryAction } from "@/lib/client/import";

type UploadState =
  | { status: "idle" }
  | { status: "uploading" }
  | { status: "processing" }
  | { status: "done"; result: ImportResult };

/** disabledReason：登録できないときの理由（閲覧専用モードなど）。null なら登録できる */
export function UploadPanel({ disabledReason, onRegistered }: { disabledReason: string | null; onRegistered: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<UploadState>({ status: "idle" });
  const busy = state.status === "uploading" || state.status === "processing";
  const disabled = busy || disabledReason !== null;

  // 測定用：登録成功の表示が描画されたら記録する（NEXT_PUBLIC_PERF=1 のときだけ動く）
  useEffect(() => {
    if (state.status !== "done") return;
    if (state.result.kind === "success") perf.recordSplitAfterPaint("CSV取り込み・保存");
    else perf.abort(`登録が成功しなかった（${state.result.kind}）`);
  }, [state]);

  const finish = (result: ImportResult) => {
    setState({ status: "done", result });
    if (result.kind === "success") onRegistered(); // 登録が成功したら集計を取り直す
  };

  const handleRegister = async () => {
    if (!file) {
      setState({ status: "done", result: { kind: "error", message: "CSV ファイルを選択してください" } });
      return;
    }
    perf.begin("登録開始→集計表示");
    finish(await registerCsv(file, (phase) => setState({ status: phase })));
  };

  const handleRecheck = async (importId: string, importToken: string) => {
    setState({ status: "processing" });
    finish(await recheckImport(importId, importToken));
  };

  // 再試行：受け付け前なら同じファイルで最初から、受け付け後なら同じ importId で結果を確かめ直す（二重登録にならない）
  const handleRetry = (retry: RetryAction) =>
    retry.mode === "register" ? handleRegister() : handleRecheck(retry.importId, retry.importToken);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="mb-3 font-bold">CSV取り込み</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-slate-600">
          売上CSV
          <input
            type="file"
            accept=".csv"
            disabled={disabled}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="rounded border border-slate-300 p-2 text-sm"
          />
        </label>
        <button
          onClick={handleRegister}
          disabled={disabled}
          className="rounded bg-teal-700 px-4 py-2 text-white disabled:opacity-50"
        >
          登録
        </button>
      </div>
      {disabledReason !== null ? (
        // 閲覧専用モード：登録欄は使えないことを表示する（API 側でも403で止める）
        <p role="status" className="mt-3 rounded border border-slate-200 bg-slate-50 p-3 text-slate-700">
          {disabledReason}
        </p>
      ) : (
        <UploadStatus state={state} onRecheck={handleRecheck} onRetry={handleRetry} />
      )}
    </section>
  );
}

function UploadStatus({
  state,
  onRecheck,
  onRetry,
}: {
  state: UploadState;
  onRecheck: (importId: string, importToken: string) => void;
  onRetry: (retry: RetryAction) => void;
}) {
  const box = "mt-3 rounded border p-3";
  if (state.status === "idle") {
    return <p className={`${box} border-slate-200 bg-slate-50 text-slate-700`}>CSVファイルを選択して「登録」を押してください。</p>;
  }
  if (state.status === "uploading" || state.status === "processing") {
    return (
      <p role="status" className={`${box} border-blue-200 bg-blue-50 text-blue-700`}>
        {state.status === "uploading" ? "ファイルを送信しています…" : "データを検証・登録しています…"}
      </p>
    );
  }

  const r = state.result;
  switch (r.kind) {
    case "success":
      return <p role="status" className={`${box} border-emerald-200 bg-emerald-50 text-emerald-700`}>登録成功：{r.rowCount.toLocaleString("ja-JP")}件を登録しました。</p>;
    case "pending":
      return (
        <p role="status" className={`${box} border-blue-200 bg-blue-50 text-blue-700`}>
          {r.message}
          <button className="ml-3 rounded border border-blue-300 bg-white px-3 py-1" onClick={() => onRecheck(r.importId, r.importToken)}>
            結果を再確認
          </button>
        </p>
      );
    case "error":
      return (
        <p role="alert" className={`${box} border-red-200 bg-red-50 text-red-700`}>
          {r.message}
          {r.retry && (
            <button className="ml-3 rounded border border-red-300 bg-white px-3 py-1" onClick={() => onRetry(r.retry!)}>
              再試行
            </button>
          )}
        </p>
      );
    case "failed":
      return (
        <div role="alert" className={`${box} border-red-200 bg-red-50 text-red-700`}>
          <p>
            {r.message}
            {/* 不正な行の件数は、1件以上あるときだけ表示する（重複の拒否などでは出さない） */}
            {r.errorCount > 0 && `（不正な行：${r.errorCount.toLocaleString("ja-JP")}件）`}
          </p>
          {r.errors.length > 0 && (
            <div className="mt-2 overflow-x-auto">
              {r.errorCount > r.errors.length && (
                <p className="text-xs">先頭 {r.errors.length} 件を表示しています（全 {r.errorCount.toLocaleString("ja-JP")} 件）</p>
              )}
              <table className="mt-1 w-full min-w-[420px] bg-white text-left text-sm text-slate-800">
                <thead>
                  <tr className="bg-slate-50 text-slate-600">
                    <th className="border-b p-2">行番号</th>
                    <th className="border-b p-2">理由</th>
                  </tr>
                </thead>
                <tbody>
                  {r.errors.map((e, i) => (
                    <tr key={i}>
                      <td className="border-b p-2">{e.line ?? "—"}</td>
                      <td className="border-b p-2">{e.reasons.join("／")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      );
  }
}

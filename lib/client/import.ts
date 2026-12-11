// ブラウザ側の登録の流れ：upload-url → 署名付きURLへ転送 → import（設計書 5.1・5.8）
// 秘密鍵は使わない。呼ぶのは自前の API と、サーバーが発行した署名付きURLだけ
import { perf } from "./perf";

export type ImportError = { line: number | null; reasons: string[] };

export type ImportResult =
  | { kind: "success"; rowCount: number }
  | { kind: "failed"; message: string; errorCount: number; errors: ImportError[] }
  // 処理中のまま結果が確定していない（失敗と決めつけない。あとで再確認する）
  | { kind: "pending"; message: string; importId: string; importToken: string }
  // 登録の手前で止まった・通信エラーなど（DB には何も登録されていない、または結果が不明）
  // retry があるときだけ「再試行」を出す（通信エラー・サーバーの一時的なエラー）
  | { kind: "error"; message: string; retry?: RetryAction };

/**
 * 再試行の方法
 * - register：登録の受け付け前（URL発行・転送）で止まった。DB にはデータが入っていないので、同じファイルで最初からやり直す
 * - recheck：受け付け後（import）で止まった。同じ importId で import を呼び直す。
 *   未処理なら処理され、処理済みなら結果が返るだけなので、二重登録にならない（設計書 5.8・7.3）
 */
export type RetryAction = { mode: "register" } | { mode: "recheck"; importId: string; importToken: string };

export type ImportPhase = "uploading" | "processing";

const RECHECK_TIMES = 10;
const RECHECK_INTERVAL_MS = 3_000;

const REGISTER_AGAIN: RetryAction = { mode: "register" };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function errorMessage(body: Record<string, unknown>, fallback: string): string {
  const error = body.error as { message?: string } | undefined;
  return error?.message ?? fallback;
}

/** import API を1回呼び、結果を読み取る。processing なら null */
async function callImport(importId: string, importToken: string): Promise<ImportResult | null> {
  const recheck: RetryAction = { mode: "recheck", importId, importToken };
  const res = await fetch("/api/import", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ importId, importToken }),
  });
  const body = await readJson(res);
  if (body.status === "completed") return { kind: "success", rowCount: body.rowCount as number };
  if (body.status === "processing") return null;
  if (body.status === "failed") {
    return {
      kind: "failed",
      message: (body.message as string) ?? "登録に失敗しました",
      errorCount: (body.errorCount as number) ?? 0,
      errors: (body.errors as ImportError[]) ?? [],
    };
  }
  const message = errorMessage(body, "登録の処理でエラーが発生しました");
  // サーバーの一時的なエラー（5xx）は、同じ importId で再試行できる。4xx（権限・入力の誤りなど）は再試行しても同じなので出さない
  return res.status >= 500 ? { kind: "error", message, retry: recheck } : { kind: "error", message };
}

/**
 * 処理中の登録を再確認する。上限の回数まで確認しても終わらなければ pending を返す（失敗にはしない）。
 * 通信エラーで応答が届かなかった場合も、結果が分かるまで成功・失敗とは扱わない（F-10）
 */
export async function recheckImport(importId: string, importToken: string, times = RECHECK_TIMES): Promise<ImportResult> {
  for (let i = 0; i < times; i++) {
    try {
      const result = await callImport(importId, importToken);
      if (result) return result;
    } catch {
      // 通信エラー：もう一度確認する
    }
    if (i < times - 1) await sleep(RECHECK_INTERVAL_MS);
  }
  return {
    kind: "pending",
    message: "登録の処理を続けています。しばらくしてから「結果を再確認」を押してください",
    importId,
    importToken,
  };
}

export async function registerCsv(file: File, onPhase?: (phase: ImportPhase) => void): Promise<ImportResult> {
  // ブラウザでの補助的なチェック（サーバー側でも必ず確かめる）
  if (!/\.csv$/i.test(file.name)) {
    return { kind: "error", message: "CSV ファイル（拡張子 .csv）を選択してください" };
  }

  onPhase?.("uploading");
  let issued: { importId: string; uploadUrl: string; importToken: string };
  try {
    const res = await fetch("/api/upload-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: file.name, fileSize: file.size }),
    });
    const body = await readJson(res);
    if (!res.ok) {
      const message = errorMessage(body, "登録を開始できませんでした");
      return res.status >= 500 ? { kind: "error", message, retry: REGISTER_AGAIN } : { kind: "error", message };
    }
    issued = body as typeof issued;
    perf.split("upload-url発行");
  } catch {
    return { kind: "error", message: "通信エラーのため登録を開始できませんでした。再試行してください", retry: REGISTER_AGAIN };
  }

  try {
    const res = await fetch(issued.uploadUrl, {
      method: "PUT",
      headers: { "content-type": "text/csv", "x-upsert": "false" },
      body: file,
    });
    if (!res.ok) {
      return {
        kind: "error",
        message: "ファイルを送信できませんでした（容量の上限は10MBです）。再試行してください",
        ...(res.status >= 500 ? { retry: REGISTER_AGAIN } : {}),
      };
    }
    perf.split("Storage転送");
  } catch {
    return { kind: "error", message: "通信エラーのためファイルを送信できませんでした。再試行してください", retry: REGISTER_AGAIN };
  }

  onPhase?.("processing");
  try {
    const result = await callImport(issued.importId, issued.importToken);
    perf.split("取り込み処理");
    if (result) return result;
  } catch {
    // 応答が届かなかった：サーバーでは処理が進んでいる可能性があるので、再確認する（5.8）
  }
  return recheckImport(issued.importId, issued.importToken);
}

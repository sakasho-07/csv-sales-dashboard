// 取り込み（POST /api/import の中身。設計書 5.1 手順4〜10・5.8・7.3）
// トークン照合・状態確認 → ファイル取得・ハッシュ → 処理開始 → 解析・検証 → 仮置き → 確定 → 一時ファイル削除
// 同じリクエストを何度送っても、処理は1回だけ行われ、同じ結果が返る（2回目以降は状態を返すだけ）
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAndValidateCsv } from "@/lib/csv/validate";
import { IMPORT_BUCKET, type ImportLimits } from "./config";
import { fromDbError, ImportApiError } from "./errors";
import { sha256Hex } from "./token";

const STAGE_CHUNK_SIZE = 5_000; // 仮置きの1回あたりの件数（要実測）
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ImportInput = { importId: string; importToken: string };

/** DB関数が返す登録の状態（import_status_json） */
type ImportStatus = {
  importId: string;
  status: "uploading" | "processing" | "completed" | "failed";
  rowCount: number | null;
  errorCount: number;
  errors: { line: number | null; reasons: string[] }[];
  errorMessage: string | null;
  reason?: string;
};

export type ImportOutcome = { httpStatus: number; body: Record<string, unknown> };

/** 性能測定用（本番では使わない）：区間ごとの時間を受け取る・確定の直前に処理を挟む */
export type ImportOptions = {
  onTiming?: (phase: string, ms: number) => void;
  beforeComplete?: () => Promise<void>;
};

/**
 * 失敗の理由（DB関数が記録するメッセージ）→ HTTP の状態コード。
 * 再確認のときも最初と同じ状態コードを返せるよう、記録されたメッセージから判断する（0004 の文言と一致させる）
 */
const FAILED_STATUS_BY_MESSAGE: Record<string, number> = {
  "同じファイルが処理中または登録済みです": 409,
  "開始期限を過ぎました。最初からやり直してください": 410,
  "登録できるデータ件数の上限を超えるため、登録できませんでした": 429,
};

/** 登録の状態を、API の応答にする */
export function toOutcome(s: ImportStatus): ImportOutcome {
  switch (s.status) {
    case "completed":
      return { httpStatus: 200, body: { status: "completed", rowCount: s.rowCount } };
    case "failed":
      return {
        httpStatus: (s.errorMessage && FAILED_STATUS_BY_MESSAGE[s.errorMessage]) || 422,
        body: {
          status: "failed",
          errorCount: s.errorCount,
          errors: s.errors,
          message: s.errorMessage ?? "登録に失敗しました",
        },
      };
    default:
      // uploading（未開始）は、この関数を呼ぶ前に処理している。processing は「処理中」
      return { httpStatus: 202, body: { status: "processing" } };
  }
}

/** リクエストの本文を確かめる */
export function parseImportInput(body: unknown): ImportInput {
  if (typeof body !== "object" || body === null) {
    throw new ImportApiError(400, "INVALID_INPUT", "リクエストの形式が正しくありません");
  }
  const { importId, importToken } = body as Record<string, unknown>;
  if (typeof importId !== "string" || !UUID_PATTERN.test(importId)) {
    throw new ImportApiError(400, "INVALID_INPUT", "importId が正しくありません");
  }
  if (typeof importToken !== "string" || importToken.length === 0 || importToken.length > 200) {
    throw new ImportApiError(400, "INVALID_INPUT", "importToken が正しくありません");
  }
  return { importId, importToken };
}

async function failImport(client: SupabaseClient, importId: string, errorCount: number, errors: unknown, message: string) {
  const { data, error } = await client.rpc("fail_import", {
    p_import_id: importId,
    p_error_count: errorCount,
    p_errors: errors,
    p_error_message: message,
  });
  if (error) throw new Error(`fail_import に失敗しました：${error.message}`);
  return data as ImportStatus;
}

/** 状態が確定した登録の一時ファイルを削除する（失敗しても登録の結果は変えない。掃除でやり直す） */
async function deleteTempFile(client: SupabaseClient, importId: string, storagePath: string) {
  try {
    const removed = await client.storage.from(IMPORT_BUCKET).remove([storagePath]);
    if (removed.error) throw new Error(removed.error.message);
    const marked = await client.rpc("mark_file_deleted", { p_import_ids: [importId] });
    if (marked.error) throw new Error(marked.error.message);
  } catch (error) {
    console.error("[processImport] 一時ファイルの削除に失敗しました", error instanceof Error ? error.message : error);
  }
}

export async function processImport(
  client: SupabaseClient,
  input: ImportInput,
  limits: ImportLimits,
  options: ImportOptions = {},
): Promise<ImportOutcome> {
  // Supabase のクエリは Promise ではなく then を持つオブジェクト（PromiseLike）なので、それも受け取れるようにする
  const timed = async <T>(phase: string, fn: () => PromiseLike<T>): Promise<T> => {
    const started = performance.now();
    try {
      return await fn();
    } finally {
      options.onTiming?.(phase, performance.now() - started);
    }
  };

  const tokenHash = sha256Hex(input.importToken);

  // 1. トークンの照合と状態の確認。開始前（uploading）でなければ、状態を返すだけ（再確認）
  const current = await timed("状態確認", () =>
    client.rpc("get_import_status", { p_import_id: input.importId, p_token_hash: tokenHash }),
  );
  if (current.error) throw fromDbError(current.error);
  if ((current.data as ImportStatus).status !== "uploading") {
    return toOutcome(current.data as ImportStatus);
  }

  // 2. Storage からファイルを取得する（保存先パスはクライアントから受け取らず、DB から読む）
  const pathResult = await client.from("imports").select("storage_path").eq("id", input.importId).single();
  if (pathResult.error) throw new Error(`保存先の取得に失敗しました：${pathResult.error.message}`);
  const storagePath: string = pathResult.data.storage_path;

  const downloaded = await timed("ファイル取得", () => client.storage.from(IMPORT_BUCKET).download(storagePath));
  if (downloaded.error) {
    // まだアップロードされていない（状態は変えないので、アップロードしてから再試行できる）
    throw new ImportApiError(409, "UPLOAD_NOT_FOUND", "ファイルがアップロードされていません。アップロードしてから再試行してください");
  }
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
  const fileHash = await timed("ハッシュ計算", async () => sha256Hex(bytes));

  // 3. 処理開始（1回だけ成立する）。開始できなければ、その時点の状態を返す
  const started = await timed("処理開始", () =>
    client.rpc("start_import", { p_import_id: input.importId, p_token_hash: tokenHash, p_file_hash: fileHash }),
  );
  if (started.error) throw fromDbError(started.error);
  const startedData = started.data as ImportStatus & { started: boolean };
  if (!startedData.started) {
    if (startedData.status === "failed") await deleteTempFile(client, input.importId, storagePath);
    return toOutcome(startedData);
  }

  let finalStatus: ImportStatus | null = null;
  try {
    // 4. 解析・検証。不正が1行でもあれば failed（エラーは先頭100件と総件数）
    if (bytes.length > limits.maxFileBytes) {
      finalStatus = await failImport(client, input.importId, 1, [{ line: null, reasons: ["ファイルサイズが上限を超えています"] }], "ファイルサイズが上限を超えています");
      return toOutcome(finalStatus);
    }
    const result = await timed("解析・検証", async () => parseAndValidateCsv(bytes));
    if (!result.ok) {
      const errors = result.errors.map((e) => ({ line: e.lineNo, reasons: e.reasons }));
      finalStatus = await failImport(client, input.importId, result.errorCount, errors, "CSV の内容に誤りがあるため、登録しませんでした");
      return toOutcome(finalStatus);
    }

    // 5. 仮置き（分割して送る）
    await timed("仮置き", async () => {
      for (let i = 0; i < result.rows.length; i += STAGE_CHUNK_SIZE) {
        const chunk = result.rows.slice(i, i + STAGE_CHUNK_SIZE).map((r) => ({
          line_no: r.lineNo,
          sale_date: r.saleDate,
          category: r.category,
          staff: r.staff,
          amount: r.amount,
        }));
        const { error } = await client.rpc("stage_sales", { p_import_id: input.importId, p_rows: chunk });
        if (error) throw new Error(`stage_sales に失敗しました（${error.code}）：${error.message}`);
      }
    });

    await options.beforeComplete?.();

    // 6. 確定。応答が届かなかった場合は、失敗と決めつけずに状態を読み直す（5.8）
    const completed = await timed("確定", () =>
      client.rpc("complete_import", {
        p_import_id: input.importId,
        p_row_count: result.rows.length,
        p_max_total_rows: limits.maxTotalRows,
      }),
    );
    if (completed.error) {
      const reread = await client.rpc("get_import_status", { p_import_id: input.importId, p_token_hash: tokenHash });
      if (reread.error) throw new Error(`確定後の状態確認に失敗しました：${reread.error.message}`);
      // processing のままなら「処理中」（202）を返し、結果は再確認で判断する
      finalStatus = reread.data as ImportStatus;
      return toOutcome(finalStatus);
    }
    finalStatus = completed.data as ImportStatus;
    return toOutcome(finalStatus);
  } catch (error) {
    if (error instanceof ImportApiError) throw error;
    // 仮置き・確定の途中で失敗：failed にして仮データを削除する（sales は変わらない）
    console.error("[processImport]", error instanceof Error ? error.message : error);
    finalStatus = await failImport(client, input.importId, 0, null, "保存中にエラーが発生したため、登録しませんでした");
    return { httpStatus: 500, body: { ...toOutcome(finalStatus).body } };
  } finally {
    // 7. 状態が確定したら（completed・failed）一時ファイルを削除する
    if (finalStatus && (finalStatus.status === "completed" || finalStatus.status === "failed")) {
      const status = finalStatus;
      await timed("ファイル削除", () => deleteTempFile(client, status.importId, storagePath));
    }
  }
}

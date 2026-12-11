// 発行（POST /api/upload-url の中身。設計書 5.1 手順2・7.2・9.4）
// 入力の確認 → 掃除 → 発行用DB関数（上限の確認・imports の作成）→ 署名付きURL
import type { SupabaseClient } from "@supabase/supabase-js";
import { runCleanup } from "./cleanup";
import { IMPORT_BUCKET, type ImportLimits } from "./config";
import { fromDbError, ImportApiError } from "./errors";
import { generateImportToken, sha256Hex } from "./token";

export type IssueInput = { fileName: string; fileSize: number };

export type IssueResult = {
  importId: string;
  uploadUrl: string; // 署名付きURL（この URL に PUT でファイルを送る）
  uploadPath: string; // Storage 上のパス（サーバーが決めたもの。import API には送らない）
  uploadToken: string; // 署名付きURL用のトークン
  importToken: string; // 処理用トークン（/api/import で使う）
  expiresAt: string; // 開始期限
};

/** リクエストの本文を確かめる */
export function parseIssueInput(body: unknown, limits: ImportLimits): IssueInput {
  if (typeof body !== "object" || body === null) {
    throw new ImportApiError(400, "INVALID_INPUT", "リクエストの形式が正しくありません");
  }
  const { fileName, fileSize } = body as Record<string, unknown>;
  if (typeof fileName !== "string" || fileName.trim().length === 0 || fileName.length > 255) {
    throw new ImportApiError(400, "INVALID_INPUT", "ファイル名が正しくありません");
  }
  if (!/\.csv$/i.test(fileName)) {
    throw new ImportApiError(400, "INVALID_FILE_TYPE", "CSV ファイル（拡張子 .csv）を選択してください");
  }
  if (typeof fileSize !== "number" || !Number.isSafeInteger(fileSize) || fileSize <= 0) {
    throw new ImportApiError(400, "INVALID_INPUT", "ファイルサイズが正しくありません");
  }
  if (fileSize > limits.maxFileBytes) {
    const mb = Math.floor(limits.maxFileBytes / 1024 / 1024);
    throw new ImportApiError(400, "FILE_TOO_LARGE", `ファイルサイズは ${mb}MB 以下にしてください`);
  }
  return { fileName, fileSize };
}

export async function issueUpload(
  client: SupabaseClient,
  input: IssueInput,
  limits: ImportLimits,
): Promise<IssueResult> {
  // 掃除（失敗しても発行は続ける。次回の発行・手動の掃除でやり直す）
  try {
    await runCleanup(client, IMPORT_BUCKET);
  } catch (error) {
    console.error("[issueUpload] 掃除に失敗しました", error instanceof Error ? error.message : error);
  }

  const importToken = generateImportToken();
  const created = await client.rpc("create_import", {
    p_file_name: input.fileName,
    p_file_size: input.fileSize,
    p_token_hash: sha256Hex(importToken),
    p_max_per_hour: limits.maxPerHour,
    p_max_concurrent: limits.maxConcurrent,
    p_max_total_rows: limits.maxTotalRows,
  });
  if (created.error) throw fromDbError(created.error);
  const { importId, storagePath, startDeadline } = created.data as {
    importId: string;
    storagePath: string;
    startDeadline: string;
  };

  const signed = await client.storage.from(IMPORT_BUCKET).createSignedUploadUrl(storagePath);
  if (signed.error) {
    // 署名付きURLを出せなかった登録は失敗にしておく（同時処理件数を占有しないため）
    await client.rpc("fail_import", {
      p_import_id: importId,
      p_error_count: 0,
      p_errors: null,
      p_error_message: "アップロード先を準備できませんでした",
    });
    throw new Error(`署名付きURLの発行に失敗しました：${signed.error.message}`);
  }

  return {
    importId,
    uploadUrl: signed.data.signedUrl,
    uploadPath: signed.data.path,
    uploadToken: signed.data.token,
    importToken,
    expiresAt: startDeadline,
  };
}

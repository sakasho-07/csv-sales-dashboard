// 掃除（設計書 9.6）：期限切れの登録を failed にし、状態が確定した登録の一時ファイルを削除する
// 手動の掃除スクリプト（scripts/cleanup.ts）からも Node 単体で読み込むため、型以外の import は書かない
import type { SupabaseClient } from "@supabase/supabase-js";

export type CleanupResult = { expired: number; timedOut: number; deletedFiles: number; failedFiles: number };

export async function runCleanup(client: SupabaseClient, bucket: string): Promise<CleanupResult> {
  const { data, error } = await client.rpc("cleanup_imports");
  if (error) throw new Error(`cleanup_imports に失敗しました：${error.message}`);

  const files: { importId: string; storagePath: string }[] = data.files;
  let deleted = 0;
  let failed = 0;
  // Storage の削除は、まとめて送りすぎないよう100件ずつ行う
  for (let i = 0; i < files.length; i += 100) {
    const chunk = files.slice(i, i + 100);
    const removed = await client.storage.from(bucket).remove(chunk.map((f) => f.storagePath));
    if (removed.error) {
      failed += chunk.length; // 次回の掃除でもう一度試す
      continue;
    }
    // 存在しないファイル（アップロードされなかったもの）も、削除済みとして記録してよい
    const marked = await client.rpc("mark_file_deleted", { p_import_ids: chunk.map((f) => f.importId) });
    if (marked.error) {
      failed += chunk.length;
      continue;
    }
    deleted += chunk.length;
  }
  return { expired: data.expired, timedOut: data.timedOut, deletedFiles: deleted, failedFiles: failed };
}

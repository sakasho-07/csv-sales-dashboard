// 取り込みの流れ（upload-url → Storage への転送 → import）をテストから実行するための部品
// 実行中の転送・取り込みを記録し、後始末（cleanupAfterImports）ではそれらが終わってから削除する
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { POST as uploadUrlPost } from "@/app/api/upload-url/route";
import { POST as importPost } from "@/app/api/import/route";
import { GET as dashboardGet } from "@/app/api/dashboard/route";
import { cleanupSeed, SEED_MARK } from "./seed";

/** 実行中の転送・取り込み。テストが時間切れになっても処理は裏で続くため、後始末の前に終了を待つ */
const inFlight = new Set<Promise<unknown>>();

function track<T>(promise: Promise<T>): Promise<T> {
  inFlight.add(promise);
  // 成功・失敗のどちらでも、終わったら記録から外す（ここでの失敗は呼び出し側が受け取る）
  promise.then(
    () => inFlight.delete(promise),
    () => inFlight.delete(promise),
  );
  return promise;
}

export type Issued = {
  importId: string;
  uploadUrl: string;
  uploadPath: string;
  uploadToken: string;
  importToken: string;
  expiresAt: string;
};

const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

export async function callUploadUrl(body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await uploadUrlPost(new Request("http://localhost/api/upload-url", json(body)));
  return { status: res.status, body: await res.json() };
}

export async function issue(fileName: string, fileSize: number): Promise<Issued> {
  const res = await callUploadUrl({ fileName, fileSize });
  if (res.status !== 200) throw new Error(`upload-url が失敗しました：${res.status} ${JSON.stringify(res.body)}`);
  return res.body as unknown as Issued;
}

/**
 * 署名付きURLへファイルを送る（ブラウザと同じく、秘密鍵は使わない）。
 * extraHeaders で公開用の鍵などを追加できる
 */
export function uploadToSignedUrl(
  uploadUrl: string,
  bytes: Uint8Array,
  contentType = "text/csv",
  extraHeaders: Record<string, string> = {},
): Promise<number> {
  return track(
    (async () => {
      const res = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "content-type": contentType, "x-upsert": "false", ...extraHeaders },
        body: Buffer.from(bytes),
      });
      await res.text();
      return res.status;
    })(),
  );
}

export function callImport(importId: string, importToken: string): Promise<{ status: number; body: Record<string, unknown> }> {
  return track(
    (async () => {
      const res = await importPost(new Request("http://localhost/api/import", json({ importId, importToken })));
      return { status: res.status, body: await res.json() };
    })(),
  );
}

export async function callDashboard(query = ""): Promise<Record<string, unknown>> {
  const res = await dashboardGet(new NextRequest(`http://localhost/api/dashboard${query}`));
  return res.json();
}

/**
 * 安全な後始末：実行中の転送・取り込みが確実に終わってから、目印の付いた登録だけを削除する。
 * 1. 目印付きで処理中（processing）の登録を、既存の DB 関数 fail_import で失敗扱いにする
 *    （残りの仮置きは DB 側で拒否され〔NOT_PROCESSING〕、取り込み処理がすぐ終わる。completed は変わらない）
 * 2. 実行中の転送・取り込みの終了を待つ（1回の通信には上限 60秒があるため、通常は長くても数分）
 * 3. 終了を確認できなければ、削除せずにエラーにする。確認できたら、処理中の登録が残っていないことも確かめてから削除する
 * waitMs は、呼び出す hook の上限（結合テスト 120秒・性能測定 600秒）より短くする
 */
export async function cleanupAfterImports(admin: SupabaseClient, waitMs: number): Promise<void> {
  const processing = await admin.from("imports").select("id").eq("status", "processing").like("file_name", `${SEED_MARK}%`);
  if (processing.error) throw new Error(`後始末の確認に失敗しました（削除はしていません）：${processing.error.message}`);
  for (const { id } of processing.data) {
    const failed = await admin.rpc("fail_import", {
      p_import_id: id,
      p_error_count: 0,
      p_errors: null,
      p_error_message: "テストの後始末のため中止しました",
    });
    if (failed.error) throw new Error(`処理中の登録を止められませんでした（削除はしていません）：${failed.error.message}`);
  }

  const pending = [...inFlight];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = await Promise.race([
    Promise.allSettled(pending).then(() => true),
    new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), waitMs))),
  ]);
  clearTimeout(timer);
  if (!settled) {
    throw new Error(`実行中の転送・取り込み ${inFlight.size} 件が ${waitMs / 1000} 秒以内に終わらないため、データを削除せずに中止しました`);
  }

  const still = await admin.from("imports").select("id", { count: "exact", head: true }).eq("status", "processing").like("file_name", `${SEED_MARK}%`);
  if (still.error || typeof still.count !== "number") throw new Error("後始末の確認に失敗しました（削除はしていません）");
  if (still.count > 0) throw new Error(`処理中の登録が ${still.count} 件残っているため、データを削除せずに中止しました`);

  await cleanupSeed(admin);
}

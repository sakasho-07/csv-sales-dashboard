// API 用のログイン確認（設計書 9.8）。各 route.ts の先頭で呼ぶ
// getCurrentUser とは別のファイルに置く（テストで getCurrentUser だけを偽物に差し替え、この判定は本物のまま確かめるため）
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { getCurrentUser } from "@/lib/supabase/auth";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * 未ログインなら 401 の応答を返す。ログイン中なら null を返す（処理を続けてよい）。
 * 確認自体に失敗したとき（設定の不備など）は 500 を返し、通さない（安全側に倒す）
 */
export async function checkApiAuth(label: string): Promise<Response | null> {
  try {
    if (await getCurrentUser()) return null;
    return Response.json(
      { error: { code: "UNAUTHORIZED", message: "ログインが必要です。ページを再読み込みして、ログインしてください" } },
      { status: 401, headers: NO_STORE },
    );
  } catch (error) {
    // cookies() などが投げる Next.js の内部エラーは握りつぶさずに投げ直す（Next.js 同梱ドキュメント unstable_rethrow）
    unstable_rethrow(error);
    console.error(`[${label}] 認証の確認に失敗`, error instanceof Error ? error.message : error);
    return Response.json(
      { error: { code: "SERVER_ERROR", message: "サーバーでエラーが発生しました。時間をおいて再試行してください" } },
      { status: 500, headers: NO_STORE },
    );
  }
}

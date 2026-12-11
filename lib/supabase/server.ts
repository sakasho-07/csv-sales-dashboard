// サーバー専用の Supabase クライアント（秘密鍵＝service_role 相当を使う）
// "server-only" により、ブラウザ側のコードから読み込むとビルドエラーになる（秘密鍵の漏えい防止）。
// service_role は RLS を迂回するため、呼び出す側で操作の制限と入力の検証を必ず行うこと（CLAUDE.md §7）。
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export function createServerClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) {
    // 値そのものはエラーメッセージに含めない
    throw new Error("環境変数 SUPABASE_URL または SUPABASE_SECRET_KEY が設定されていません");
  }
  // supabase-js が /rest/v1 などを自分で付け足すため、URL はパスなし（https://xxxx.supabase.co）にする
  if (!/^https:\/\/[^/]+\/?$/.test(url)) {
    throw new Error("環境変数 SUPABASE_URL は https://xxxx.supabase.co の形（パスなし）で設定してください");
  }

  return createClient(url, secretKey, {
    // サーバーではログイン状態を保存・更新しない
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

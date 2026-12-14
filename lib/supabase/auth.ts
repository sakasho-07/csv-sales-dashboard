// ログイン状態（Supabase Auth）を扱うサーバー専用の部品（設計書 9.8）
// - ログイン状態は cookie に保存する。読み書きは @supabase/ssr に任せる
// - 使う鍵は公開用の鍵（publishable key）。ログインの確認だけに使い、DB の操作には使わない
//   （DB の操作は今までどおり lib/supabase/server.ts の service_role で行う）
// - 鍵はサーバーでだけ使うので、NEXT_PUBLIC_ は付けない
import "server-only";
import { cookies } from "next/headers";
import { createServerClient as createSsrClient } from "@supabase/ssr";
import { AUTH_COOKIE_OPTIONS } from "./auth-cookie";

/** 認証に使う接続先と公開用の鍵。未設定なら例外（値そのものはメッセージに含めない） */
export function getAuthEnv(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error("環境変数 SUPABASE_URL または SUPABASE_PUBLISHABLE_KEY が設定されていません");
  }
  return { url, key };
}

/** cookie を読み書きする認証用クライアント（Server Component・Server Action・Route Handler で使う） */
export async function createAuthClient() {
  const cookieStore = await cookies();
  const { url, key } = getAuthEnv();
  return createSsrClient(url, key, {
    cookieOptions: AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Component からは cookie を書けない。ログイン状態の更新は proxy.ts が行うので、ここでは無視する
        }
      },
    },
  });
}

export type CurrentUser = { id: string; email: string | null };

/**
 * ログイン中のユーザーを返す。未ログイン・cookie が不正・期限切れなら null。
 * getUser() は Supabase の認証サーバーに問い合わせて確かめる（cookie の中身をそのまま信用しない）
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const supabase = await createAuthClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

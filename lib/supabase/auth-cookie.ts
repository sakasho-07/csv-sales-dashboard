// ログイン状態を保存する cookie の設定（lib/supabase/auth.ts と proxy.ts で共通に使う。設計書 9.8）
// @supabase/ssr の初期設定は httpOnly: false（ブラウザの JavaScript から読める）。
// このアプリはブラウザから Supabase に直接つながず、cookie を JavaScript で読む必要がないため、
// httpOnly にして、万一スクリプトを埋め込まれてもトークンを読み取られないようにする
import type { CookieOptionsWithName } from "@supabase/ssr";

export const AUTH_COOKIE_OPTIONS: CookieOptionsWithName = {
  path: "/",
  sameSite: "lax",
  httpOnly: true,
  // 本番（https）では secure を付け、暗号化されていない通信では送らない
  secure: process.env.NODE_ENV === "production",
};

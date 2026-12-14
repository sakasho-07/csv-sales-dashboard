"use server";
// ログイン・ログアウトの Server Action（サーバーで動く関数。ブラウザからフォーム送信で呼ばれる）
// アカウントは管理者が Supabase で事前に作成する。ここに会員登録の処理は置かない
import { redirect } from "next/navigation";
import { parseLoginInput } from "@/lib/auth/login-input";
import { createAuthClient } from "@/lib/supabase/auth";

export type LoginState = { error: string | null; email: string };

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = parseLoginInput(formData);
  const email = typeof formData.get("email") === "string" ? String(formData.get("email")).trim() : "";
  if (!parsed.ok) return { error: parsed.message, email };

  try {
    const supabase = await createAuthClient();
    // 成功すると、ログイン状態が cookie に保存される（createAuthClient の setAll）
    const { error } = await supabase.auth.signInWithPassword(parsed.value);
    if (error) {
      if (error.status === 429) {
        return { error: "ログインの試行回数が多すぎます。時間をおいて再試行してください", email };
      }
      // どちらが誤っているか（アカウントの有無）を推測されないよう、同じ文言にする
      return { error: "メールアドレスまたはパスワードが正しくありません", email };
    }
  } catch (error) {
    console.error("[login]", error instanceof Error ? error.message : error);
    return { error: "ログインできませんでした。時間をおいて再試行してください", email };
  }
  // redirect は例外を投げて画面を移すので、try の外で呼ぶ
  redirect("/");
}

export async function logout(): Promise<void> {
  try {
    const supabase = await createAuthClient();
    // scope: "local"：この端末のログインだけを終える（同じアカウントを使うほかの端末は終えない）
    await supabase.auth.signOut({ scope: "local" });
  } catch (error) {
    console.error("[logout]", error instanceof Error ? error.message : error);
  }
  redirect("/login");
}

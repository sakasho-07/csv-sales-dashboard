// ログインフォームの入力チェック（画面から切り離し、単体テストできる関数にする）
// 細かい形式は Supabase 側でも確かめるので、ここでは空欄と極端な長さだけを止める

export type LoginInput = { email: string; password: string };

export type ParseLoginResult = { ok: true; value: LoginInput } | { ok: false; message: string };

const MAX_EMAIL = 254; // メールアドレスの最大長
const MAX_PASSWORD = 72; // Supabase Auth（bcrypt）で使われるパスワードの最大長

export function parseLoginInput(formData: FormData): ParseLoginResult {
  const rawEmail = formData.get("email");
  const rawPassword = formData.get("password");
  // メールアドレスだけ前後の空白を除く（パスワードは空白も文字として扱う）
  const email = typeof rawEmail === "string" ? rawEmail.trim() : "";
  const password = typeof rawPassword === "string" ? rawPassword : "";

  if (email === "" || password === "") {
    return { ok: false, message: "メールアドレスとパスワードを入力してください" };
  }
  if (email.length > MAX_EMAIL || !email.includes("@") || password.length > MAX_PASSWORD) {
    // 原因を細かく出さず、ログイン失敗と同じ文言にする
    return { ok: false, message: "メールアドレスまたはパスワードが正しくありません" };
  }
  return { ok: true, value: { email, password } };
}

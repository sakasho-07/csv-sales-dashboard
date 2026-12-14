// ログインフォームの入力チェック（T-13）
import { describe, expect, it } from "vitest";
import { parseLoginInput } from "@/lib/auth/login-input";

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

describe("parseLoginInput", () => {
  it("正しい入力：メールアドレスの前後の空白だけを除く", () => {
    expect(parseLoginInput(form({ email: "  user@example.com ", password: " pass " }))).toEqual({
      ok: true,
      value: { email: "user@example.com", password: " pass " },
    });
  });

  it.each([
    [{ email: "", password: "x" }],
    [{ email: "   ", password: "x" }],
    [{ email: "user@example.com", password: "" }],
    [{}],
  ])("空欄はエラー：%o", (fields) => {
    expect(parseLoginInput(form(fields))).toEqual({ ok: false, message: "メールアドレスとパスワードを入力してください" });
  });

  it.each([
    [{ email: "no-at-mark", password: "x" }],
    [{ email: `${"a".repeat(250)}@x.jp`, password: "x" }],
    [{ email: "user@example.com", password: "a".repeat(73) }],
  ])("形式・長さの誤りは、ログイン失敗と同じ文言：%#", (fields) => {
    expect(parseLoginInput(form(fields))).toEqual({
      ok: false,
      message: "メールアドレスまたはパスワードが正しくありません",
    });
  });
});

"use client";
// ログインフォーム。送信すると Server Action（login）がサーバーで動き、
// 失敗したときはエラーメッセージを、成功したときは "/" への移動を返す
import { useActionState } from "react";
import { login, type LoginState } from "./actions";

const INITIAL: LoginState = { error: null, email: "" };

export function LoginForm() {
  // state：login が返した結果／formAction：form に渡す関数／pending：送信中なら true
  const [state, formAction, pending] = useActionState(login, INITIAL);

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded border border-slate-200 bg-white p-5">
      <label className="flex flex-col gap-1">
        <span className="text-sm text-slate-700">メールアドレス</span>
        <input
          name="email"
          type="email"
          autoComplete="username"
          required
          defaultValue={state.email}
          className="rounded border border-slate-300 px-3 py-2"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-slate-700">パスワード</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="rounded border border-slate-300 px-3 py-2"
        />
      </label>
      {state.error && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-red-700">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded bg-slate-800 px-4 py-2 text-white disabled:opacity-50"
      >
        {pending ? "ログインしています…" : "ログイン"}
      </button>
    </form>
  );
}

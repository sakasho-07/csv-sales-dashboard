// ログイン画面（/login）。アカウントは管理者が事前に作成する（会員登録の画面はない）
import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  return (
    <div className="min-h-full bg-slate-100 text-slate-900">
      <header className="bg-slate-800 px-[5%] py-5 text-white">
        <b className="text-xl">SALES / INSIGHT</b>
      </header>
      <main className="mx-auto max-w-sm p-4 sm:p-6">
        <h1 className="mb-4 text-2xl font-bold">ログイン</h1>
        <LoginForm />
      </main>
    </div>
  );
}

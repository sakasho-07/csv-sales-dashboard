// ダッシュボード画面（Server Component）。状態と API の呼び出しは DashboardClient が行う
// 閲覧専用モードかどうかは、リクエストのたびにサーバー側で読む（設計書 8.1・9.5）
// - cacheComponents が有効なため、connection() で「リクエスト時に読む」ことを示す（ビルド時の値で固定しない）
// - 画面の表示は補助。登録 API（upload-url・import）は、サーバー側で必ず確かめて403を返す
import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { DashboardClient } from "@/components/DashboardClient";
import { getImportConfig } from "@/lib/import/config";
import { getCurrentUser } from "@/lib/supabase/auth";
import { logout } from "./login/actions";

/** 登録できないときの理由（登録できるなら null）。設定値が不正なときも、安全側に倒して登録できない扱いにする */
function registrationNotice(): string | null {
  try {
    const config = getImportConfig();
    return config.enabled ? null : config.reason;
  } catch {
    return "登録の設定に誤りがあるため、CSV の登録を受け付けていません";
  }
}

async function Dashboard() {
  await connection();
  // ログインの確認（本当の確認はここで行う。proxy.ts の確認は簡易チェック）。未ログインなら /login へ
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <DashboardClient registrationNotice={registrationNotice()} />;
}

export default function Home() {
  return (
    <div className="min-h-full bg-slate-100 text-slate-900">
      <header className="flex items-center justify-between bg-slate-800 px-[5%] py-5 text-white">
        <b className="text-xl">SALES / INSIGHT</b>
        {/* ログアウト：フォーム送信で Server Action（logout）を呼ぶ */}
        <form action={logout}>
          <button type="submit" className="rounded border border-white/40 px-3 py-1 text-sm">
            ログアウト
          </button>
        </form>
      </header>
      <main className="mx-auto max-w-6xl p-4 sm:p-6">
        <h1 className="text-2xl font-bold">売上ダッシュボード</h1>
        <p className="mb-4 text-slate-600">売上データを取り込み、実績と傾向を確認します。</p>
        <Suspense
          fallback={
            <p role="status" className="rounded border border-blue-200 bg-blue-50 p-3 text-blue-700">
              画面を読み込んでいます…
            </p>
          }
        >
          <Dashboard />
        </Suspense>
      </main>
    </div>
  );
}

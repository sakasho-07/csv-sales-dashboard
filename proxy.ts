// Proxy（Next.js 16 で middleware から名前が変わったもの）。画面を表示する前に動く（設計書 9.8）
// 役割は2つだけ：
//   1. ログイン状態（cookie）の有効期限が近ければ更新する
//   2. 未ログインで画面を開いたら /login へ移す（簡易チェック。本当の確認は app/page.tsx と各 API で行う）
// API（/api/*）は対象外。API は各 route.ts で確認し、未ログインなら401を返す
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { AUTH_COOKIE_OPTIONS } from "@/lib/supabase/auth-cookie";

export async function proxy(request: NextRequest) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    // 設定がなければ通さない（安全側に倒す）。値そのものは出さない
    return new NextResponse("認証の設定がありません", { status: 500 });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookieOptions: AUTH_COOKIE_OPTIONS,
    cookies: {
      getAll: () => request.cookies.getAll(),
      // 更新された cookie を、この先の処理（request）とブラウザへの応答（response）の両方に反映する
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  // getUser() は認証サーバーに問い合わせて確かめる。期限切れが近ければ、この中で更新（setAll）される
  const { data } = await supabase.auth.getUser();

  if (!data.user && request.nextUrl.pathname !== "/login") {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return response;
}

export const config = {
  // API・静的ファイル・画像・favicon 以外のすべてで動かす
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};

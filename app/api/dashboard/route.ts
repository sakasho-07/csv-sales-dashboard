// GET /api/dashboard?start=YYYY-MM-DD&end=YYYY-MM-DD&category=...（すべて任意）
// 集計RPC の結果（KPI・月次・カテゴリ別・担当者別・カテゴリ一覧・データ期間）を JSON で返す（設計書 7.4）。
// リクエストのクエリを読むため、Cache Components が有効でもリクエストのたびに実行される。use cache は使わない。
import type { NextRequest } from "next/server";
import { fetchDashboard, parseDashboardQuery } from "@/lib/dashboard/query";
import { checkApiAuth } from "@/lib/auth/api-guard";
import { createServerClient } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status, headers: NO_STORE });
}

export async function GET(request: NextRequest) {
  // 未ログインなら401（入力の確認より先に行う）
  const denied = await checkApiAuth("GET /api/dashboard");
  if (denied) return denied;

  const query = parseDashboardQuery(request.nextUrl.searchParams);
  if (!query.ok) {
    return errorResponse(400, "INVALID_QUERY", query.message);
  }

  try {
    const data = await fetchDashboard(createServerClient(), query.filter);
    return Response.json(data, { headers: NO_STORE });
  } catch (error) {
    // 詳しい原因はサーバーのログにだけ出し、利用者には返さない
    console.error("[GET /api/dashboard]", error instanceof Error ? error.message : error);
    return errorResponse(500, "FETCH_FAILED", "集計結果を取得できませんでした。時間をおいて再試行してください");
  }
}

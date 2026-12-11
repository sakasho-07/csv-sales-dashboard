// 集計API（GET /api/dashboard）の入力検証と、集計RPC の呼び出し（設計書 6.1・7.4）
// ※ category の長さの上限は、CSV 側の文字数上限とあわせて保留中のため、ここでは設けない
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidDate } from "@/lib/csv/validate";

export type DashboardFilter = {
  start: string | null; // YYYY-MM-DD（その日を含む）
  end: string | null; // YYYY-MM-DD（その日を含む）
  category: string | null; // null は「すべて」
};

/** 集計RPC の戻り値（金額は文字列） */
export type DashboardData = {
  kpi: { total: string; count: number; average: string };
  monthly: { month: string; total: string }[];
  byCategory: { name: string; total: string }[];
  byStaff: { name: string; total: string }[];
  categories: string[];
  dataRange: { from: string; to: string } | null;
};

/** クエリ文字列から絞り込み条件を取り出して検証する */
export function parseDashboardQuery(
  params: URLSearchParams,
): { ok: true; filter: DashboardFilter } | { ok: false; message: string } {
  // 同じパラメータが2つ以上あると、どちらを使うか曖昧になるのでエラーにする
  for (const key of ["start", "end", "category"]) {
    if (params.getAll(key).length > 1) {
      return { ok: false, message: `${key} が複数指定されています` };
    }
  }

  // 空文字は「指定なし」として扱う
  const start = params.get("start") || null;
  const end = params.get("end") || null;
  const category = params.get("category") || null;

  if (start !== null && !isValidDate(start)) {
    return { ok: false, message: "開始日は YYYY-MM-DD 形式の実在する日付で指定してください" };
  }
  if (end !== null && !isValidDate(end)) {
    return { ok: false, message: "終了日は YYYY-MM-DD 形式の実在する日付で指定してください" };
  }
  // YYYY-MM-DD は文字列の大小＝日付の前後
  if (start !== null && end !== null && start > end) {
    return { ok: false, message: "開始日は終了日以前の日付を指定してください" };
  }

  return { ok: true, filter: { start, end, category } };
}

/** 集計RPC を呼ぶ。失敗したら例外を投げる */
export async function fetchDashboard(client: SupabaseClient, filter: DashboardFilter): Promise<DashboardData> {
  const { data, error } = await client.rpc("get_dashboard", {
    p_start: filter.start,
    p_end: filter.end,
    p_category: filter.category,
  });
  if (error) {
    throw new Error(`get_dashboard の呼び出しに失敗しました（${error.code}）：${error.message}`);
  }
  return data as DashboardData;
}

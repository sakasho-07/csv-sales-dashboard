// POST /api/import { importId, importToken }
// 開始前なら取り込みを行い、それ以外なら状態を返す（処理と再確認を兼ねる。設計書 7.3）
// 閲覧専用モードではサーバー側で403を返す
import { getImportConfig } from "@/lib/import/config";
import { errorToResponse, ImportApiError } from "@/lib/import/errors";
import { parseImportInput, processImport } from "@/lib/import/process";
import { checkApiAuth } from "@/lib/auth/api-guard";
import { createServerClient } from "@/lib/supabase/server";

// 1回の取り込みの最大実行時間（秒）。Vercel Hobby の上限300秒に合わせる
export const maxDuration = 300;

export async function POST(request: Request) {
  // 未ログインなら401（閲覧専用モードの確認〔403〕より先に行う）
  const denied = await checkApiAuth("POST /api/import");
  if (denied) return denied;

  try {
    const config = getImportConfig();
    if (!config.enabled) {
      throw new ImportApiError(403, "REGISTRATION_DISABLED", config.reason);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ImportApiError(400, "INVALID_INPUT", "リクエストの形式が正しくありません");
    }
    const input = parseImportInput(body);

    const outcome = await processImport(createServerClient(), input, config.limits);
    return Response.json(outcome.body, { status: outcome.httpStatus, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorToResponse(error, "POST /api/import");
  }
}

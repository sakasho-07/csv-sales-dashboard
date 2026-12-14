// POST /api/upload-url { fileName, fileSize }
// 署名付きURL・importId・処理用トークンを発行する（設計書 7.2）。閲覧専用モードではサーバー側で403を返す
import { getImportConfig } from "@/lib/import/config";
import { errorToResponse, ImportApiError } from "@/lib/import/errors";
import { issueUpload, parseIssueInput } from "@/lib/import/issue";
import { checkApiAuth } from "@/lib/auth/api-guard";
import { createServerClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  // 未ログインなら401（閲覧専用モードの確認〔403〕より先に行う）
  const denied = await checkApiAuth("POST /api/upload-url");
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
    const input = parseIssueInput(body, config.limits);

    const result = await issueUpload(createServerClient(), input, config.limits);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorToResponse(error, "POST /api/upload-url");
  }
}

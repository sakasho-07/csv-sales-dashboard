// 取り込みAPIのエラー（HTTP の状態コードと、画面に返すコード・メッセージ）
export class ImportApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** DB関数のエラーコード（PT404 など）を、HTTP の状態コードに読み替える */
export function fromDbError(error: { code?: string; message: string }): ImportApiError {
  switch (error.code) {
    case "PT404":
      return new ImportApiError(404, "NOT_FOUND", "登録が見つかりません");
    case "PT409":
      return new ImportApiError(409, "CONFLICT", "現在の状態では処理できません");
    case "PT410":
      return new ImportApiError(410, "EXPIRED", "確認できる期限を過ぎました");
    case "PT429":
      return new ImportApiError(429, "LIMIT_EXCEEDED", "登録の上限に達しています。時間をおいて再試行してください");
    default:
      return new ImportApiError(500, "SERVER_ERROR", "サーバーでエラーが発生しました。時間をおいて再試行してください");
  }
}

/** Route Handler 用：エラーを JSON の応答にする（詳しい原因はサーバーのログにだけ出す） */
export function errorToResponse(error: unknown, label: string): Response {
  const apiError =
    error instanceof ImportApiError
      ? error
      : new ImportApiError(500, "SERVER_ERROR", "サーバーでエラーが発生しました。時間をおいて再試行してください");
  if (apiError.status >= 500) {
    console.error(`[${label}]`, error instanceof Error ? error.message : error);
  }
  return Response.json(
    { error: { code: apiError.code, message: apiError.message } },
    { status: apiError.status, headers: { "Cache-Control": "no-store" } },
  );
}

// テスト用の準備ファイル（結合テスト・性能測定で読み込む。vitest.config.mts の setupFiles）
// 通信が詰まったときに、テストの時間切れまで待ち続けないよう、1回の通信（fetch）に上限を付ける。
// - テストの中で動く本番の処理（Supabase への通信）にもかかる。本番のコードは変えない
// - 呼び出し側が付けた AbortSignal は上書きせず、上限のシグナルと組み合わせる（どちらかで中止される）
// - 上限：既定 60秒（TEST_FETCH_TIMEOUT_MS で変更できる）。正常時の1回の通信は遅い回線でも最大約8秒（2026-12-11 の測定）
// - テスト全体の上限（結合テスト 90秒・性能測定 600秒）より短くし、通信の詰まりを先にわかりやすいエラーで知らせる

export const FETCH_TIMEOUT_MS = Number(process.env.TEST_FETCH_TIMEOUT_MS ?? 60_000);

const originalFetch = globalThis.fetch;

/** エラーメッセージ用の場所。接続先のホスト名（プロジェクトID）は出さず、パスだけにする */
function pathOf(input: RequestInfo | URL): string {
  try {
    const url = typeof input === "string" ? new URL(input) : input instanceof URL ? input : new URL(input.url);
    return url.pathname;
  } catch {
    return "(不明)";
  }
}

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  // 既存のシグナル（init の指定、なければ Request に付いているもの）を残して組み合わせる
  const existing = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const signal = existing ? AbortSignal.any([existing, timeout]) : timeout;
  try {
    return await originalFetch(input, { ...init, signal });
  } catch (error) {
    // 上限による中止だけを言い換える（呼び出し側の中止・ほかのエラーはそのまま）
    if (timeout.aborted && !existing?.aborted) {
      throw new Error(`通信が ${FETCH_TIMEOUT_MS / 1000} 秒以内に終わりませんでした（通信が詰まった可能性）：${pathOf(input)}`, { cause: error });
    }
    throw error;
  }
};

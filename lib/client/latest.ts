// 連続した操作で、古い応答が新しい表示を上書きしないための仕組み（設計書 8.3）
// - 新しいリクエストを始めると、前のリクエストを AbortController で中止する
// - リクエストに番号を振り、最新の番号の応答だけを「有効」として返す

export type LatestResult<T> = { stale: true } | { stale: false; value: T };

export function createLatestRequest() {
  let seq = 0;
  let controller: AbortController | null = null;

  return {
    async run<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<LatestResult<T>> {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      const id = ++seq;
      try {
        const value = await fn(current.signal);
        return id === seq ? { stale: false, value } : { stale: true };
      } catch (error) {
        // 古いリクエストの失敗（中止を含む）は無視する
        if (id !== seq) return { stale: true };
        throw error;
      }
    },
    /** 実行中のリクエストを中止し、その応答を無効にする */
    cancel() {
      controller?.abort();
      seq++;
    },
  };
}

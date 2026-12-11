import { describe, expect, it } from "vitest";
import { createLatestRequest } from "@/lib/client/latest";

/** 指定した時間のあとに値を返す。中止されたら例外 */
function delayed<T>(value: T, ms: number, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(value), ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("aborted", "AbortError"));
    });
  });
}

describe("createLatestRequest（古い応答で上書きしない）", () => {
  it("遅れて届いた古い応答は無効になり、最新の応答だけが有効になる", async () => {
    const latest = createLatestRequest();
    const old = latest.run((signal) => delayed("古い条件の結果", 50, signal));
    const recent = latest.run((signal) => delayed("新しい条件の結果", 10, signal));
    expect(await recent).toEqual({ stale: false, value: "新しい条件の結果" });
    expect(await old).toEqual({ stale: true });
  });

  it("新しいリクエストを始めると、前のリクエストは中止される", async () => {
    const latest = createLatestRequest();
    let aborted = false;
    const old = latest.run(async (signal) => {
      signal.addEventListener("abort", () => (aborted = true));
      return delayed("x", 50, signal);
    });
    await latest.run(async () => "y");
    await old;
    expect(aborted).toBe(true);
  });

  it("最新のリクエストの失敗は、そのまま例外として伝える", async () => {
    const latest = createLatestRequest();
    await expect(latest.run(async () => Promise.reject(new Error("失敗")))).rejects.toThrow("失敗");
  });

  it("中止（cancel）すると、実行中の応答は無効になる", async () => {
    const latest = createLatestRequest();
    const pending = latest.run((signal) => delayed("x", 20, signal));
    latest.cancel();
    expect(await pending).toEqual({ stale: true });
  });
});

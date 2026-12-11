// GET /api/dashboard の単体テスト。DB には接続せず、Supabase クライアントを偽物に差し替える。
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createServerClient: () => ({ rpc }),
}));

const { GET } = await import("@/app/api/dashboard/route");

const call = (query = "") => GET(new NextRequest(`http://localhost/api/dashboard${query}`));

const SAMPLE = {
  kpi: { total: "35000", count: 3, average: "11667" },
  monthly: [{ month: "2026-01", total: "20000" }],
  byCategory: [{ name: "家電", total: "27000" }],
  byStaff: [{ name: "田中", total: "27000" }],
  categories: ["家具", "家電"],
  dataRange: { from: "2026-01", to: "2026-02" },
};

beforeEach(() => {
  rpc.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/dashboard", () => {
  it("200：集計RPC の結果をそのまま返し、条件を引数で渡す", async () => {
    rpc.mockResolvedValue({ data: SAMPLE, error: null });
    const res = await call(`?start=2026-01-01&end=2026-01-31&category=${encodeURIComponent("家電")}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(SAMPLE);
    expect(rpc).toHaveBeenCalledWith("get_dashboard", {
      p_start: "2026-01-01",
      p_end: "2026-01-31",
      p_category: "家電",
    });
  });

  it("200：条件なしなら、すべて null で呼ぶ", async () => {
    rpc.mockResolvedValue({ data: SAMPLE, error: null });
    expect((await call()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("get_dashboard", { p_start: null, p_end: null, p_category: null });
  });

  it("400：開始日が終了日より後。RPC は呼ばない", async () => {
    const res = await call("?start=2026-02-01&end=2026-01-01");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("INVALID_QUERY");
    expect(body.error.message).toContain("開始日");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("400：日付の形式が不正", async () => {
    expect((await call("?end=2026-13-01")).status).toBe(400);
  });

  it("500：RPC がエラーを返したら、詳しい原因は返さずに FETCH_FAILED", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
    const res = await call();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("FETCH_FAILED");
    expect(JSON.stringify(body)).not.toContain("statement timeout");
    expect(console.error).toHaveBeenCalled();
  });

  it("500：接続そのものに失敗した場合も FETCH_FAILED", async () => {
    rpc.mockRejectedValue(new Error("fetch failed"));
    const res = await call();
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("FETCH_FAILED");
  });
});

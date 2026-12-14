// API 3つのログイン確認（T-13）。DB・認証サーバーには接続しない
// getCurrentUser は tests/setup/auth-logged-in.ts で偽物になっている。ここでは戻り値を変えて確かめる
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCurrentUser } from "@/lib/supabase/auth";

const rpc = vi.fn();
const createServerClient = vi.fn(() => ({ rpc }));
vi.mock("@/lib/supabase/server", () => ({ createServerClient: () => createServerClient() }));

const { GET: dashboardGet } = await import("@/app/api/dashboard/route");
const { POST: uploadUrlPost } = await import("@/app/api/upload-url/route");
const { POST: importPost } = await import("@/app/api/import/route");

const json = (body: unknown) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// 3つの API を、それぞれ正しい形のリクエストで呼ぶ
const CALLS = [
  ["GET /api/dashboard", () => dashboardGet(new NextRequest("http://localhost/api/dashboard"))],
  ["POST /api/upload-url", () => uploadUrlPost(new Request("http://localhost/api/upload-url", json({ fileName: "a.csv", fileSize: 10 })))],
  ["POST /api/import", () => importPost(new Request("http://localhost/api/import", json({ importId: "x", importToken: "y" })))],
] as const;

beforeEach(() => {
  rpc.mockReset();
  createServerClient.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.mocked(getCurrentUser).mockReset();
  vi.mocked(getCurrentUser).mockImplementation(async () => ({ id: "test-user", email: "test@example.com" }));
  vi.restoreAllMocks();
});

describe("未ログイン", () => {
  it.each(CALLS)("%s は401を返し、DB に触れない", async (_label, call) => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "ログインが必要です。ページを再読み込みして、ログインしてください" },
    });
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("入力が不正でも、先に401を返す（入力の確認より認証が先）", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const res = await dashboardGet(new NextRequest("http://localhost/api/dashboard?start=bad"));
    expect(res.status).toBe(401);
  });
});

describe("認証の確認に失敗（設定の不備など）", () => {
  it.each(CALLS)("%s は500を返し、通さない", async (_label, call) => {
    vi.mocked(getCurrentUser).mockRejectedValue(new Error("環境変数がない"));
    const res = await call();
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("SERVER_ERROR");
    expect(createServerClient).not.toHaveBeenCalled();
  });
});

describe("ログイン中", () => {
  it("GET /api/dashboard は集計 RPC まで進む", async () => {
    rpc.mockResolvedValue({
      data: {
        kpi: { total: "0", count: 0, average: "0" },
        monthly: [],
        byCategory: [],
        byStaff: [],
        categories: [],
        dataRange: null,
      },
      error: null,
    });
    const res = await dashboardGet(new NextRequest("http://localhost/api/dashboard"));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

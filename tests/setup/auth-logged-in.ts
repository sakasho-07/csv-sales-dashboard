// すべてのテストで、getCurrentUser（@/lib/supabase/auth）を「ログイン中」を返す偽物に差し替える。
// 本物は cookies()（リクエストの中でしか使えない）と認証サーバーを使うため、テストから route.ts を直接呼べなくなるのを防ぐ。
// - 判定そのもの（checkApiAuth：lib/auth/api-guard.ts）は本物のまま動く
// - 未ログイン時の動き（401）は tests/auth/api-auth.test.ts で、戻り値を null に変えて確かめる
// - 本物の Supabase Auth の動きは tests/integration/auth.test.ts で確かめる
import { vi } from "vitest";

vi.mock("@/lib/supabase/auth", () => ({
  getCurrentUser: vi.fn(async () => ({ id: "test-user", email: "test@example.com" })),
  createAuthClient: vi.fn(() => {
    throw new Error("テストでは createAuthClient を使わない");
  }),
  getAuthEnv: vi.fn(),
}));

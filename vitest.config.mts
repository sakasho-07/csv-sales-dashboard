import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("./", import.meta.url));

// DB に接続するテスト（結合テスト・性能測定）だけに渡す環境変数
// （.env.local の SUPABASE_* と、認証の結合テスト用の TEST_LOGIN_*）
const dbEnv = () => loadEnv("test", root, ["SUPABASE_", "TEST_LOGIN_"]);

// すべてのテストで、ログイン中のユーザーを偽物に差し替える（tests/setup/auth-logged-in.ts）
const AUTH_SETUP = "tests/setup/auth-logged-in.ts";

export default defineConfig({
  resolve: {
    alias: {
      // tsconfig.json と同じく、@/ をプロジェクトのルートとして扱う
      "@": root,
      // "server-only" は Next.js のサーバー以外で読み込むと例外を投げるため、テストでは空の部品に差し替える
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    projects: [
      {
        // 単体テスト（npm test）：DB に接続しない
        extends: true,
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/integration/**", "tests/perf/**"],
          setupFiles: [AUTH_SETUP],
        },
      },
      {
        // 結合テスト（npm run test:integration）：.env.local のテスト用プロジェクトに接続する
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          env: dbEnv(),
          // 1回の通信の上限（60秒。tests/setup/fetch-timeout.ts）より長くし、通信の詰まりを先にわかりやすいエラーで知らせる
          setupFiles: ["tests/setup/fetch-timeout.ts", AUTH_SETUP],
          testTimeout: 90_000,
          hookTimeout: 120_000,
          // 同じ DB を使うので、ファイルを同時に実行しない（データが混ざるのを防ぐ）
          fileParallelism: false,
        },
      },
      {
        // 性能測定（npm run perf:rpc）
        extends: true,
        test: {
          name: "perf",
          include: ["tests/perf/**/*.perf.test.ts"],
          env: dbEnv(),
          setupFiles: ["tests/setup/fetch-timeout.ts", AUTH_SETUP],
          testTimeout: 600_000,
          hookTimeout: 600_000,
          fileParallelism: false,
        },
      },
    ],
  },
});

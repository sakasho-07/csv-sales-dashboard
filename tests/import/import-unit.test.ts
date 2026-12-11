// 取り込みAPIの単体テスト（DB に接続しない）
import { describe, expect, it, vi, afterEach } from "vitest";
import { getImportConfig } from "@/lib/import/config";
import { ImportApiError } from "@/lib/import/errors";
import { parseIssueInput } from "@/lib/import/issue";
import { parseImportInput, toOutcome } from "@/lib/import/process";
import { generateImportToken, sha256Hex } from "@/lib/import/token";
import { POST as uploadUrlPost } from "@/app/api/upload-url/route";
import { POST as importPost } from "@/app/api/import/route";

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;
const DEV_LIMITS = { maxPerHour: 30, maxConcurrent: 3, maxTotalRows: 1_000_000, maxFileBytes: 10 * 1024 * 1024 };

describe("getImportConfig", () => {
  it("開発中で環境変数がなければ、暫定値で登録を許可する", () => {
    expect(getImportConfig(env({ NODE_ENV: "development" }))).toEqual({ enabled: true, limits: DEV_LIMITS });
  });

  it("環境変数があれば、その値を使う", () => {
    const config = getImportConfig(
      env({ NODE_ENV: "development", IMPORT_MAX_PER_HOUR: "5", IMPORT_MAX_CONCURRENT: "1", IMPORT_MAX_TOTAL_ROWS: "200", IMPORT_MAX_FILE_BYTES: "1000" }),
    );
    expect(config).toEqual({ enabled: true, limits: { maxPerHour: 5, maxConcurrent: 1, maxTotalRows: 200, maxFileBytes: 1000 } });
  });

  it("REGISTRATION_ENABLED=false なら閲覧専用モード", () => {
    expect(getImportConfig(env({ NODE_ENV: "development", REGISTRATION_ENABLED: "false" })).enabled).toBe(false);
  });

  it("本番で REGISTRATION_ENABLED が未設定なら登録を止める", () => {
    expect(getImportConfig(env({ NODE_ENV: "production" })).enabled).toBe(false);
  });

  it("本番で上限値がそろっていなければ登録を止める", () => {
    const config = getImportConfig(env({ NODE_ENV: "production", REGISTRATION_ENABLED: "true", IMPORT_MAX_PER_HOUR: "30" }));
    expect(config.enabled).toBe(false);
  });

  it("本番ですべてそろっていれば登録を許可する", () => {
    const config = getImportConfig(
      env({ NODE_ENV: "production", REGISTRATION_ENABLED: "true", IMPORT_MAX_PER_HOUR: "30", IMPORT_MAX_CONCURRENT: "3", IMPORT_MAX_TOTAL_ROWS: "1000000", IMPORT_MAX_FILE_BYTES: "10485760" }),
    );
    expect(config).toEqual({ enabled: true, limits: DEV_LIMITS });
  });

  it("不正な値・DB総行数が 9,007,199 を超える値は例外", () => {
    expect(() => getImportConfig(env({ NODE_ENV: "development", IMPORT_MAX_PER_HOUR: "abc" }))).toThrow();
    expect(() => getImportConfig(env({ NODE_ENV: "development", IMPORT_MAX_PER_HOUR: "0" }))).toThrow();
    expect(() => getImportConfig(env({ NODE_ENV: "development", IMPORT_MAX_TOTAL_ROWS: "9007200" }))).toThrow();
  });
});

describe("token", () => {
  it("トークンは毎回違い、32バイト（base64url で43文字）", () => {
    const a = generateImportToken();
    expect(a).toHaveLength(43);
    expect(a).not.toBe(generateImportToken());
  });

  it("ハッシュ値は SHA-256 の16進数64文字", () => {
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("parseIssueInput（upload-url の入力）", () => {
  it("正しい入力を受け付ける（拡張子の大文字・小文字は問わない）", () => {
    expect(parseIssueInput({ fileName: "sales.CSV", fileSize: 100 }, DEV_LIMITS)).toEqual({ fileName: "sales.CSV", fileSize: 100 });
  });

  it.each([
    ["本文がない", null, "INVALID_INPUT"],
    ["ファイル名がない", { fileSize: 1 }, "INVALID_INPUT"],
    ["拡張子が .csv 以外", { fileName: "sales.xlsx", fileSize: 1 }, "INVALID_FILE_TYPE"],
    ["ファイル名が長すぎる", { fileName: `${"a".repeat(252)}.csv`, fileSize: 1 }, "INVALID_INPUT"],
    ["サイズが0", { fileName: "a.csv", fileSize: 0 }, "INVALID_INPUT"],
    ["サイズが整数でない", { fileName: "a.csv", fileSize: 1.5 }, "INVALID_INPUT"],
    ["サイズが上限超え", { fileName: "a.csv", fileSize: 10 * 1024 * 1024 + 1 }, "FILE_TOO_LARGE"],
  ])("%s → 400", (_label, body, code) => {
    try {
      parseIssueInput(body, DEV_LIMITS);
      throw new Error("例外になるはず");
    } catch (error) {
      expect(error).toBeInstanceOf(ImportApiError);
      expect((error as ImportApiError).status).toBe(400);
      expect((error as ImportApiError).code).toBe(code);
    }
  });
});

describe("parseImportInput（import の入力）", () => {
  it("正しい入力を受け付ける", () => {
    const input = { importId: "123e4567-e89b-12d3-a456-426614174000", importToken: "token" };
    expect(parseImportInput(input)).toEqual(input);
  });

  it.each([
    ["importId が UUID でない", { importId: "abc", importToken: "t" }],
    ["importToken がない", { importId: "123e4567-e89b-12d3-a456-426614174000" }],
    ["本文がオブジェクトでない", "text"],
  ])("%s → 400", (_label, body) => {
    expect(() => parseImportInput(body)).toThrow(ImportApiError);
  });
});

describe("toOutcome（状態 → 応答）", () => {
  const base = { importId: "x", rowCount: null, errorCount: 0, errors: [], errorMessage: null };

  it("completed → 200、processing → 202", () => {
    expect(toOutcome({ ...base, status: "completed", rowCount: 3 })).toEqual({
      httpStatus: 200,
      body: { status: "completed", rowCount: 3 },
    });
    expect(toOutcome({ ...base, status: "processing" }).httpStatus).toBe(202);
  });

  it("failed は理由に応じて 409・410・429、それ以外は 422", () => {
    const failed = (errorMessage: string) => toOutcome({ ...base, status: "failed", errorMessage }).httpStatus;
    expect(failed("同じファイルが処理中または登録済みです")).toBe(409);
    expect(failed("開始期限を過ぎました。最初からやり直してください")).toBe(410);
    expect(failed("登録できるデータ件数の上限を超えるため、登録できませんでした")).toBe(429);
    expect(failed("CSV の内容に誤りがあるため、登録しませんでした")).toBe(422);
  });
});

describe("閲覧専用モード：サーバー側で 403 を返す", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["POST /api/upload-url", uploadUrlPost, { fileName: "a.csv", fileSize: 1 }],
    ["POST /api/import", importPost, { importId: "123e4567-e89b-12d3-a456-426614174000", importToken: "t" }],
  ] as const)("%s", async (_label, POST, body) => {
    vi.stubEnv("REGISTRATION_ENABLED", "false");
    const res: Response = await POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("REGISTRATION_DISABLED");
  });
});

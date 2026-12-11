// ブラウザ側の登録の流れの単体テスト（fetch を偽物に差し替える）
import { afterEach, describe, expect, it, vi } from "vitest";
import { recheckImport, registerCsv } from "@/lib/client/import";

const ISSUED = { importId: "id-1", uploadUrl: "https://storage.example/upload", importToken: "token-1" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const csvFile = () => new File(["sale_date,category,staff,amount\n2026-01-10,家電,田中,1\n"], "sales.csv", { type: "text/csv" });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("registerCsv", () => {
  it("upload-url → 転送 → import の順に呼び、成功を返す", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(200, ISSUED))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(json(200, { status: "completed", rowCount: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await registerCsv(csvFile())).toEqual({ kind: "success", rowCount: 1 });
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/upload-url", ISSUED.uploadUrl, "/api/import"]);
    expect(fetchMock.mock.calls[1][1].headers["content-type"]).toBe("text/csv");
  });

  it("検証エラー（422）は failed として、エラー一覧と総件数を返す", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(json(200, ISSUED))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(json(422, { status: "failed", errorCount: 150, errors: [{ line: 3, reasons: ["x"] }], message: "誤り" })));
    expect(await registerCsv(csvFile())).toEqual({ kind: "failed", message: "誤り", errorCount: 150, errors: [{ line: 3, reasons: ["x"] }] });
  });

  it("拡張子が .csv 以外なら、API を呼ばずにエラー", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await registerCsv(new File(["a"], "sales.xlsx"));
    expect(result.kind).toBe("error");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("upload-url のエラー（403 など）は、サーバーのメッセージを表示する", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(403, { error: { code: "REGISTRATION_DISABLED", message: "閲覧専用モード" } })));
    expect(await registerCsv(csvFile())).toEqual({ kind: "error", message: "閲覧専用モード" });
  });

  it("import の応答が届かなければ再確認し、その結果を返す（失敗と決めつけない）", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(json(200, ISSUED))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockRejectedValueOnce(new TypeError("network error"))
      .mockResolvedValueOnce(json(200, { status: "completed", rowCount: 1 })));
    expect(await registerCsv(csvFile())).toEqual({ kind: "success", rowCount: 1 });
  });
});

describe("registerCsv：再試行の方法（工程10 B）", () => {
  it("upload-url が通信エラー → 最初からやり直す再試行（register）", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new TypeError("network error")));
    expect(await registerCsv(csvFile())).toMatchObject({ kind: "error", retry: { mode: "register" } });
  });

  it("upload-url が 5xx → register、4xx（403 など）→ 再試行なし", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(500, { error: { message: "x" } })));
    expect(await registerCsv(csvFile())).toMatchObject({ kind: "error", retry: { mode: "register" } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(429, { error: { message: "上限" } })));
    expect(await registerCsv(csvFile())).toEqual({ kind: "error", message: "上限" });
  });

  it("転送が通信エラー・5xx → register、4xx → 再試行なし", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(200, ISSUED)).mockRejectedValueOnce(new TypeError("network error")));
    expect(await registerCsv(csvFile())).toMatchObject({ kind: "error", retry: { mode: "register" } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(200, ISSUED)).mockResolvedValueOnce(new Response("", { status: 503 })));
    expect(await registerCsv(csvFile())).toMatchObject({ kind: "error", retry: { mode: "register" } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(200, ISSUED)).mockResolvedValueOnce(new Response("", { status: 413 })));
    expect((await registerCsv(csvFile())) as { retry?: unknown }).not.toHaveProperty("retry");
  });

  it("import が 5xx → 同じ importId で確かめ直す再試行（recheck）。新しい登録は始めない", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(200, ISSUED))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(json(500, { error: { message: "サーバーエラー" } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await registerCsv(csvFile())).toEqual({
      kind: "error",
      message: "サーバーエラー",
      retry: { mode: "recheck", importId: ISSUED.importId, importToken: ISSUED.importToken },
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("import が 4xx（再試行しても同じ）→ 再試行なし", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(json(200, ISSUED))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(json(403, { error: { message: "閲覧専用モード" } })));
    expect(await registerCsv(csvFile())).toEqual({ kind: "error", message: "閲覧専用モード" });
  });

  it("recheck の再試行：サーバーで登録済みなら、同じ importId で結果（成功）を受け取るだけ（upload-url は呼ばない）", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json(200, { status: "completed", rowCount: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await recheckImport(ISSUED.importId, ISSUED.importToken)).toEqual({ kind: "success", rowCount: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/import");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ importId: ISSUED.importId, importToken: ISSUED.importToken });
  });
});

describe("recheckImport", () => {
  it("上限の回数まで処理中（202）が続けば pending を返し、失敗にはしない", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(async () => json(202, { status: "processing" }));
    vi.stubGlobal("fetch", fetchMock);
    const promise = recheckImport("id-1", "token-1", 3);
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.kind).toBe("pending");
    expect(result).toMatchObject({ importId: "id-1", importToken: "token-1" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("通信エラーが続いても pending（結果が分かるまで成功・失敗にしない）", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network error")));
    const promise = recheckImport("id-1", "token-1", 2);
    await vi.runAllTimersAsync();
    expect((await promise).kind).toBe("pending");
  });
});

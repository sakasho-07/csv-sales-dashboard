import { describe, expect, it } from "vitest";
import { parseDashboardQuery } from "@/lib/dashboard/query";

const parse = (query: string) => parseDashboardQuery(new URLSearchParams(query));

describe("parseDashboardQuery：正常系", () => {
  it("指定なし → すべて null（全件）", () => {
    expect(parse("")).toEqual({ ok: true, filter: { start: null, end: null, category: null } });
  });

  it("期間とカテゴリを取り出す（日本語のカテゴリも可）", () => {
    expect(parse(`start=2026-01-01&end=2026-01-31&category=${encodeURIComponent("家電")}`)).toEqual({
      ok: true,
      filter: { start: "2026-01-01", end: "2026-01-31", category: "家電" },
    });
  });

  it("開始日＝終了日は可", () => {
    expect(parse("start=2026-01-10&end=2026-01-10").ok).toBe(true);
  });

  it("片方だけの指定も可", () => {
    expect(parse("start=2026-01-10")).toEqual({ ok: true, filter: { start: "2026-01-10", end: null, category: null } });
    expect(parse("end=2026-01-10")).toEqual({ ok: true, filter: { start: null, end: "2026-01-10", category: null } });
  });

  it("空文字は指定なしとして扱う", () => {
    expect(parse("start=&end=&category=")).toEqual({ ok: true, filter: { start: null, end: null, category: null } });
  });

  it("知らないパラメータは無視する", () => {
    expect(parse("foo=bar").ok).toBe(true);
  });
});

describe("parseDashboardQuery：異常系", () => {
  it.each([
    ["開始日が終了日より後", "start=2026-02-01&end=2026-01-31", "開始日は終了日以前"],
    ["開始日の形式が違う", "start=2026/01/01", "開始日"],
    ["終了日が実在しない", "end=2026-02-29", "終了日"],
    ["日付ではない", "start=abc", "開始日"],
    ["同じパラメータが複数", "category=a&category=b", "複数"],
  ])("%s → エラー", (_label, query, message) => {
    const result = parse(query);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(message);
  });
});

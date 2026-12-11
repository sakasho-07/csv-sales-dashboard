import { describe, expect, it } from "vitest";
import { decodeUtf8, parseCsvText } from "@/lib/csv/parse";

const encode = (text: string) => new TextEncoder().encode(text);

describe("decodeUtf8", () => {
  it("UTF-8 の文字列を読める", () => {
    expect(decodeUtf8(encode("家電,田中"))).toBe("家電,田中");
  });

  it("先頭の BOM を取り除く", () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...encode("sale_date")]);
    expect(decodeUtf8(withBom)).toBe("sale_date");
  });

  it("UTF-8 として不正なバイトがあれば null を返す", () => {
    // 0x82 0xA0 は Shift-JIS の「あ」。UTF-8 としては不正
    expect(decodeUtf8(new Uint8Array([0x82, 0xa0]))).toBeNull();
  });
});

describe("parseCsvText", () => {
  it("各行をカンマで区切り、行番号を付ける", () => {
    const records = parseCsvText("a,b\n1,2\n3,4");
    expect(records.map((r) => [r.lineNo, r.fields])).toEqual([
      [1, ["a", "b"]],
      [2, ["1", "2"]],
      [3, ["3", "4"]],
    ]);
  });

  it("引用符の中のカンマ・改行・二重引用符を1つの値として読む", () => {
    const records = parseCsvText('a,b\n"x,y","line1\nline2"\n"say ""hi""",z');
    expect(records[1].fields).toEqual(["x,y", "line1\nline2"]);
    expect(records[2].fields).toEqual(['say "hi"', "z"]);
  });

  it("引用符の中に改行がある行は、行が始まる行番号で示し、次の行はずれない", () => {
    const records = parseCsvText('a,b\n1,"x\ny\nz"\n2,w');
    expect(records.map((r) => r.lineNo)).toEqual([1, 2, 5]);
  });

  it("空行・空白だけの行も1行として返し、行番号を数える", () => {
    const records = parseCsvText("a,b\n\n   \n1,2");
    expect(records.map((r) => [r.lineNo, r.fields])).toEqual([
      [1, ["a", "b"]],
      [2, [""]],
      [3, ["   "]],
      [4, ["1", "2"]],
    ]);
  });

  it("改行コードが CRLF でも行番号が正しい", () => {
    const records = parseCsvText('a,b\r\n1,"x\r\ny"\r\n2,3\r\n');
    expect(records[1].fields).toEqual(["1", "x\r\ny"]);
    expect(records.map((r) => r.lineNo).slice(0, 3)).toEqual([1, 2, 4]);
  });

  it("引用符の閉じ忘れをエラーコードとして返す", () => {
    const records = parseCsvText('a,b\n1,"unclosed\n2,3');
    expect(records[1].parseErrors).toContain("MissingQuotes");
  });
});

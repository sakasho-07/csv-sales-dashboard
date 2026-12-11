// 取り込みの流れ（upload-url → Storage への転送 → import）をテストから実行するための部品
import { NextRequest } from "next/server";
import { POST as uploadUrlPost } from "@/app/api/upload-url/route";
import { POST as importPost } from "@/app/api/import/route";
import { GET as dashboardGet } from "@/app/api/dashboard/route";

export type Issued = {
  importId: string;
  uploadUrl: string;
  uploadPath: string;
  uploadToken: string;
  importToken: string;
  expiresAt: string;
};

const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

export async function callUploadUrl(body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await uploadUrlPost(new Request("http://localhost/api/upload-url", json(body)));
  return { status: res.status, body: await res.json() };
}

export async function issue(fileName: string, fileSize: number): Promise<Issued> {
  const res = await callUploadUrl({ fileName, fileSize });
  if (res.status !== 200) throw new Error(`upload-url が失敗しました：${res.status} ${JSON.stringify(res.body)}`);
  return res.body as unknown as Issued;
}

/**
 * 署名付きURLへファイルを送る（ブラウザと同じく、秘密鍵は使わない）。
 * extraHeaders で公開用の鍵などを追加できる
 */
export async function uploadToSignedUrl(
  uploadUrl: string,
  bytes: Uint8Array,
  contentType = "text/csv",
  extraHeaders: Record<string, string> = {},
): Promise<number> {
  const res = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "content-type": contentType, "x-upsert": "false", ...extraHeaders },
    body: Buffer.from(bytes),
  });
  await res.text();
  return res.status;
}

export async function callImport(importId: string, importToken: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await importPost(new Request("http://localhost/api/import", json({ importId, importToken })));
  return { status: res.status, body: await res.json() };
}

export async function callDashboard(query = ""): Promise<Record<string, unknown>> {
  const res = await dashboardGet(new NextRequest(`http://localhost/api/dashboard${query}`));
  return res.json();
}

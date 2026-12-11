// 処理用トークン（設計書 5.2）：推測できない32バイトの乱数。DB にはハッシュ値（SHA-256）だけを保存する
import { createHash, randomBytes } from "node:crypto";

export function generateImportToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

// 手動の掃除スクリプト（設計書 9.6）。公開APIを通さず、ローカルから service_role で実行する。
// 閲覧専用モードでも実行できる（閲覧専用モードでは upload-url が呼ばれず、自動の掃除が動かないため）。
// 実行：node --env-file=.env.local scripts/cleanup.ts
import { createClient } from "@supabase/supabase-js";
import { runCleanup } from "../lib/import/cleanup.ts";

const IMPORT_BUCKET = "csv-imports"; // lib/import/config.ts と同じ値

const url = process.env.SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
if (!url || !secretKey) {
  console.error("環境変数 SUPABASE_URL または SUPABASE_SECRET_KEY が設定されていません");
  process.exit(1);
}

const client = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const result = await runCleanup(client, IMPORT_BUCKET);
console.log(
  `掃除が終わりました：期限切れ ${result.expired} 件、時間切れ ${result.timedOut} 件を失敗に変更。` +
    `一時ファイル ${result.deletedFiles} 件を削除（削除できなかったもの ${result.failedFiles} 件）`,
);

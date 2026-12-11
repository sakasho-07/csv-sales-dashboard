// テストデータの投入と後始末（結合テスト・性能測定用。テスト用プロジェクトだけで使う）
// - CSV は本番の検証関数（lib/csv）で読み、imports（completed）と sales に直接入れる
// - 投入した登録には目印（file_name の先頭が SEED_MARK）を付け、後始末では目印の付いた登録だけを削除する
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseAndValidateCsv } from "@/lib/csv/validate";

export const SEED_MARK = "__seed__";
const CHUNK_SIZE = 5_000;

/**
 * DB に、テストで作ったもの以外のデータがないことを確かめる。
 * 突合では DB の全データを集計するため、ほかのデータがあると正しく比べられない。ほかのデータは消さずに止める。
 */
export async function assertOnlyTestData(client: SupabaseClient): Promise<void> {
  const { count, error } = await client
    .from("imports")
    .select("id", { count: "exact", head: true })
    .not("file_name", "like", `${SEED_MARK}%`);
  if (error || typeof count !== "number") {
    throw new Error(`DB の確認に失敗しました：${error?.message ?? "件数を取得できません"}`);
  }
  if (count > 0) {
    throw new Error(`テストで作ったもの以外の登録が ${count} 件あります。データを消さずに中止します`);
  }
}

/** CSV を検証して DB に入れ、作った import の id を返す */
export async function seedCsv(client: SupabaseClient, csvText: string, label: string): Promise<string> {
  const bytes = new TextEncoder().encode(csvText);
  const result = parseAndValidateCsv(bytes);
  if (!result.ok) {
    throw new Error(`投入するCSVが不正です：${JSON.stringify(result.errors.slice(0, 3))}`);
  }

  const now = Date.now();
  const uniqueId = randomUUID();
  const imp = await client
    .from("imports")
    .insert({
      file_name: `${SEED_MARK}${label}.csv`,
      file_size: bytes.length,
      storage_path: `${SEED_MARK}/${uniqueId}.csv`,
      token_hash: "seed",
      status: "completed",
      // 同じCSVを何度投入しても重複判定にかからないよう、毎回違うハッシュ値にする
      file_hash: createHash("sha256").update(uniqueId).digest("hex"),
      row_count: result.rows.length,
      start_deadline: new Date(now).toISOString(),
      check_deadline: new Date(now).toISOString(),
      completed_at: new Date(now).toISOString(),
    })
    .select("id")
    .single();
  if (imp.error) throw new Error(`imports の作成に失敗しました：${imp.error.message}`);
  const importId: string = imp.data.id;

  for (let i = 0; i < result.rows.length; i += CHUNK_SIZE) {
    const chunk = result.rows.slice(i, i + CHUNK_SIZE).map((r) => ({
      import_id: importId,
      sale_date: r.saleDate,
      category: r.category,
      staff: r.staff,
      amount: r.amount,
    }));
    const { error } = await client.from("sales").insert(chunk);
    if (error) throw new Error(`sales の投入に失敗しました：${error.message}`);
  }
  return importId;
}

/** 目印の付いた登録（テストで投入したもの）だけを、Storage の一時ファイルも含めて削除する */
export async function cleanupSeed(client: SupabaseClient): Promise<void> {
  const { data, error } = await client
    .from("imports")
    .select("id, storage_path")
    .like("file_name", `${SEED_MARK}%`);
  if (error) throw new Error(`後始末の対象を取得できません：${error.message}`);

  // テストで作った登録の一時ファイル（存在しないものは無視される）
  const paths = data.map((d) => d.storage_path as string).filter((p) => p.startsWith("imports/"));
  for (let i = 0; i < paths.length; i += 100) {
    const removed = await client.storage.from("csv-imports").remove(paths.slice(i, i + 100));
    if (removed.error) throw new Error(`一時ファイルの削除に失敗しました：${removed.error.message}`);
  }

  for (const { id } of data) {
    const sales = await client.from("sales").delete().eq("import_id", id);
    if (sales.error) throw new Error(`sales の削除に失敗しました：${sales.error.message}`);
    const imp = await client.from("imports").delete().eq("id", id);
    if (imp.error) throw new Error(`imports の削除に失敗しました：${imp.error.message}`);
  }
}

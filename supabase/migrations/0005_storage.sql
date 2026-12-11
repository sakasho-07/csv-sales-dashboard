-- 0005_storage.sql：CSV の一時保存用バケットと、DB容量の確認用関数（設計書 9.3、10章）
-- 適用方法：0004 のあとに、Supabase の SQL Editor に貼り付けて実行する（テスト用プロジェクト）

-- 1. 非公開バケット。容量の上限は開発・テスト用の暫定値 10MB（本番の値は未確定）
--    受け付ける種類は text/csv だけ（アップロード時に text/csv を指定して送る）
--    storage.objects に anon 向けのポリシーは作らない（署名付きURLでだけアップロードできる）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('csv-imports', 'csv-imports', false, 10485760, array['text/csv'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 2. DB容量の確認用（性能測定で、仮置き中・確定後の容量を測る）。service_role だけが実行できる
create or replace function public.get_db_stats()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'database', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'sales', pg_catalog.pg_total_relation_size('public.sales'),
    'salesStaging', pg_catalog.pg_total_relation_size('public.sales_staging'),
    'imports', pg_catalog.pg_total_relation_size('public.imports'));
$$;

revoke execute on function public.get_db_stats() from public, anon, authenticated;
grant execute on function public.get_db_stats() to service_role;

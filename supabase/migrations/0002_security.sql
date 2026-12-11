-- 0002_security.sql：RLS と権限（設計書 9.2）
-- 適用方法：0001 のあとに、Supabase の SQL Editor に貼り付けて実行する（テスト用プロジェクト）
-- 方針：anon・authenticated（公開用の鍵）からは何もできないようにし、service_role（秘密鍵）にだけ権限を与える

-- 1. RLS を有効にする。ポリシーは作らないので、RLS の対象になるロールの操作はすべて拒否される
alter table public.imports       enable row level security;
alter table public.sales         enable row level security;
alter table public.sales_staging enable row level security;

-- 2. 公開用のロールから、テーブルとシーケンスの権限をすべて外す（RLS に加えた二重の対策）
revoke all on table public.imports, public.sales, public.sales_staging from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;

-- 3. service_role にだけ、必要な権限を明示して与える
grant select, insert, update, delete on table public.imports, public.sales, public.sales_staging to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 4. 今後この SQL Editor（postgres ロール）で作るテーブル・シーケンス・関数も、
--    公開用のロールが既定で使えないようにする（関数は PUBLIC が既定で実行できるため、PUBLIC からも外す）
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;

-- 確認用（任意）：次の SELECT で、anon・authenticated の権限がすべて false になっていることを確かめられる
-- select t.table_name, r.role,
--        has_table_privilege(r.role, 'public.' || t.table_name, 'select') as can_select,
--        has_table_privilege(r.role, 'public.' || t.table_name, 'insert') as can_insert
--   from (values ('imports'), ('sales'), ('sales_staging')) as t(table_name)
--  cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
--  order by 1, 2;

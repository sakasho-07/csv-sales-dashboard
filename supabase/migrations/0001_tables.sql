-- 0001_tables.sql：テーブル・制約・インデックス（設計書 4.2・4.3）
-- 適用方法：Supabase の SQL Editor に貼り付けて実行する（テスト用プロジェクト）
-- ※ category・staff の最大文字数（100文字）は保留中のため、ここでは「1文字以上」だけを制約にする

-- 取り込み履歴（失敗した登録も残す）
create table public.imports (
  id                    uuid primary key default gen_random_uuid(),
  file_name             text not null check (char_length(file_name) between 1 and 255),
  file_size             bigint not null check (file_size > 0),          -- 申告されたサイズ
  storage_path          text not null unique,                            -- サーバーが決める
  token_hash            text not null,                                   -- 処理用トークンのハッシュ値
  status                text not null default 'uploading'
                          check (status in ('uploading', 'processing', 'completed', 'failed')),
  file_hash             text check (file_hash ~ '^[0-9a-f]{64}$'),       -- SHA-256（処理開始時に記録）
  row_count             integer check (row_count between 1 and 100000),  -- 検証済みの行数
  error_count           integer not null default 0 check (error_count >= 0), -- 不正行の総件数
  errors                jsonb,                                           -- 先頭100件まで
  error_message         text,                                            -- 失敗の理由
  created_at            timestamptz not null default now(),
  start_deadline        timestamptz not null,                            -- 発行から2時間
  check_deadline        timestamptz not null,                            -- 発行から24時間
  processing_started_at timestamptz,
  completed_at          timestamptz,
  file_deleted_at       timestamptz                                      -- 一時ファイルを削除した日時
);

-- 同じファイルの同時処理・再登録を防ぐ（失敗した登録は対象外）
create unique index imports_file_hash_active
  on public.imports (file_hash)
  where status in ('processing', 'completed');

-- 登録回数の数え上げ・掃除用
create index imports_status_created_at on public.imports (status, created_at);

-- 売上明細（確定した登録の行だけが入る。集計の対象）
create table public.sales (
  id         bigint generated always as identity primary key,
  import_id  uuid not null references public.imports (id) on delete restrict,
  sale_date  date not null,
  category   text not null check (char_length(category) >= 1),
  staff      text not null check (char_length(staff) >= 1),
  amount     bigint not null check (amount between 0 and 999999999)
);

create index sales_sale_date on public.sales (sale_date);
create index sales_category_sale_date on public.sales (category, sale_date);
create index sales_import_id on public.sales (import_id);

-- 仮置き（確定前。集計には使わない）
create table public.sales_staging (
  import_id  uuid not null references public.imports (id) on delete cascade,
  line_no    integer not null,                                           -- ファイル上の行番号
  sale_date  date not null,
  category   text not null check (char_length(category) >= 1),
  staff      text not null check (char_length(staff) >= 1),
  amount     bigint not null check (amount between 0 and 999999999),
  primary key (import_id, line_no)                                       -- 同じ行の二重登録を防ぐ
);

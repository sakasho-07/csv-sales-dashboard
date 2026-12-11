-- 0004_import_functions.sql：取り込み用のDB関数（設計書 5.2〜5.9、9.6）
-- 適用方法：0003 のあとに、Supabase の SQL Editor に貼り付けて実行する（テスト用プロジェクト）
--
-- 共通の決まり
-- - 1件の登録（imports の1行）の状態は、必ずこの関数の中で「行ロック → 状態の確認 → 変更」の順に扱う（5.9）
-- - ロックは「imports の行ロック → 上限判定用ロック」の順だけで取る（デッドロック防止）
-- - completed を別の状態に変える処理は作らない。失敗に変える更新は status in ('uploading','processing') を条件にする
-- - 失敗の記録・仮データの削除をしたあとは例外を投げない（例外を投げるとロールバックされるため）。
--   結果は JSON で返す。例外を投げるのは「何も変更していない」場合だけ
-- - エラーコード（PostgREST の決まりで HTTP の状態コードになる）：
--   PT404 見つからない／PT409 状態が合わない／PT410 確認期限切れ／PT429 上限超過
-- - 上限値は引数で受け取る（値はサーバー専用の環境変数で持つ。設計書 5.4）

-- 上限判定用ロックのキー（発行と確定で共通）
-- pg_advisory_xact_lock(230023)

-- ───────────────────────────────────────────────
-- 登録の状態を JSON にする（ほかの関数から使う）
create or replace function public.import_status_json(p_import_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'importId', i.id,
    'status', i.status,
    'rowCount', i.row_count,
    'errorCount', i.error_count,
    'errors', coalesce(i.errors, '[]'::jsonb),
    'errorMessage', i.error_message)
  from public.imports i
  where i.id = p_import_id;
$$;

-- ───────────────────────────────────────────────
-- 発行：上限を確かめてから imports を作る（上限判定用ロックだけを取る）
create or replace function public.create_import(
  p_file_name      text,
  p_file_size      bigint,
  p_token_hash     text,     -- 処理用トークンの SHA-256（トークンそのものは保存しない）
  p_max_per_hour   integer,  -- 1時間あたりの登録回数の上限（アプリ全体）
  p_max_concurrent integer,  -- 同時に処理できる件数の上限（uploading・processing の合計）
  p_max_total_rows bigint    -- DB総行数の上限
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_id    uuid := gen_random_uuid();
  v_path  text;
  v_count bigint;
begin
  -- 同時に発行されても数え間違えないよう、ロックを取ってから数える
  perform pg_advisory_xact_lock(230023);

  select count(*) into v_count from public.imports where created_at > now() - interval '1 hour';
  if v_count >= p_max_per_hour then
    raise exception using errcode = 'PT429', message = 'LIMIT_PER_HOUR';
  end if;

  select count(*) into v_count from public.imports where status in ('uploading', 'processing');
  if v_count >= p_max_concurrent then
    raise exception using errcode = 'PT429', message = 'LIMIT_CONCURRENT';
  end if;

  select count(*) into v_count from public.sales;
  if v_count >= p_max_total_rows then
    raise exception using errcode = 'PT429', message = 'LIMIT_TOTAL_ROWS';
  end if;

  -- 保存先パスはサーバー（DB）が決める。クライアントからは受け取らない
  v_path := 'imports/' || v_id::text || '.csv';
  insert into public.imports (id, file_name, file_size, storage_path, token_hash, start_deadline, check_deadline)
  values (v_id, p_file_name, p_file_size, v_path, p_token_hash,
          now() + interval '2 hours', now() + interval '24 hours');

  return jsonb_build_object('importId', v_id, 'storagePath', v_path,
                            'startDeadline', now() + interval '2 hours');
end;
$$;

-- ───────────────────────────────────────────────
-- 処理開始：uploading → processing（1回だけ成立する）
create or replace function public.start_import(p_import_id uuid, p_token_hash text, p_file_hash text)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_status         text;
  v_start_deadline timestamptz;
begin
  -- 行ロックを取り、トークンを照合する。合わなければ「見つからない」（登録の有無を知られないため）
  select i.status, i.start_deadline into v_status, v_start_deadline
    from public.imports i
   where i.id = p_import_id and i.token_hash = p_token_hash
     for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'IMPORT_NOT_FOUND';
  end if;

  -- すでに開始済み・完了・失敗なら、処理せずに今の状態を返す（再試行・二重送信）
  if v_status <> 'uploading' then
    return public.import_status_json(p_import_id) || jsonb_build_object('started', false);
  end if;

  if now() >= v_start_deadline then
    update public.imports
       set status = 'failed', error_message = '開始期限を過ぎました。最初からやり直してください'
     where id = p_import_id and status = 'uploading';
    return public.import_status_json(p_import_id)
           || jsonb_build_object('started', false, 'reason', 'START_EXPIRED');
  end if;

  begin
    update public.imports
       set status = 'processing', file_hash = p_file_hash, processing_started_at = now()
     where id = p_import_id and status = 'uploading';
  exception when unique_violation then
    -- 同じ内容のファイルが処理中または登録済み（imports_file_hash_active）。
    -- この例外は内側のブロックだけを取り消すので、下の failed への更新は残る
    update public.imports
       set status = 'failed', file_hash = p_file_hash,
           error_message = '同じファイルが処理中または登録済みです'
     where id = p_import_id and status = 'uploading';
    return public.import_status_json(p_import_id)
           || jsonb_build_object('started', false, 'reason', 'DUPLICATE_FILE');
  end;

  return public.import_status_json(p_import_id) || jsonb_build_object('started', true);
end;
$$;

-- ───────────────────────────────────────────────
-- 仮置き：検証済みの行を sales_staging に入れる（分割して何度も呼ぶ。再送しても二重に入らない）
-- p_rows：[{ "line_no": 2, "sale_date": "2026-01-10", "category": "家電", "staff": "田中", "amount": 12000 }, ...]
create or replace function public.stage_sales(p_import_id uuid, p_rows jsonb)
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_status   text;
  v_started  timestamptz;
  v_inserted integer;
begin
  select i.status, i.processing_started_at into v_status, v_started
    from public.imports i
   where i.id = p_import_id
     for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'IMPORT_NOT_FOUND';
  end if;
  -- failed になった処理（異常終了と判断されたものを含む）からの登録は受け付けない
  if v_status <> 'processing' or v_started < now() - interval '10 minutes' then
    raise exception using errcode = 'PT409', message = 'NOT_PROCESSING';
  end if;

  insert into public.sales_staging (import_id, line_no, sale_date, category, staff, amount)
  select p_import_id, r.line_no, r.sale_date, r.category, r.staff, r.amount
    from jsonb_to_recordset(p_rows)
         as r(line_no integer, sale_date date, category text, staff text, amount bigint)
  on conflict (import_id, line_no) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

-- ───────────────────────────────────────────────
-- 失敗の記録：failed にして仮データを削除する（completed は変えない）
create or replace function public.fail_import(
  p_import_id     uuid,
  p_error_count   integer,  -- 不正行の総件数（ファイル全体のエラーなら 1）
  p_errors        jsonb,    -- エラーの先頭100件
  p_error_message text      -- 失敗の理由
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_status text;
begin
  select i.status into v_status
    from public.imports i
   where i.id = p_import_id
     for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'IMPORT_NOT_FOUND';
  end if;

  if v_status in ('uploading', 'processing') then
    update public.imports
       set status = 'failed', error_count = coalesce(p_error_count, 0),
           errors = p_errors, error_message = p_error_message
     where id = p_import_id and status in ('uploading', 'processing');
    delete from public.sales_staging where import_id = p_import_id;
  end if;

  return public.import_status_json(p_import_id);
end;
$$;

-- ───────────────────────────────────────────────
-- 確定：仮置きの行を1つのトランザクションで sales へ移し、completed にする（5.7）
create or replace function public.complete_import(
  p_import_id      uuid,
  p_row_count      integer,  -- 検証済みの行数（仮置きの件数と一致しなければ確定しない）
  p_max_total_rows bigint    -- DB総行数の上限
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_status  text;
  v_started timestamptz;
  v_staged  bigint;
  v_total   bigint;
begin
  -- 1. 行ロック
  select i.status, i.processing_started_at into v_status, v_started
    from public.imports i
   where i.id = p_import_id
     for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'IMPORT_NOT_FOUND';
  end if;

  -- 2. 状態の確認。完了・失敗済みなら何もせずに結果を返す（応答が届かなかったときの再試行に対応）
  if v_status in ('completed', 'failed') then
    return public.import_status_json(p_import_id);
  end if;
  if v_status <> 'processing' then
    raise exception using errcode = 'PT409', message = 'NOT_PROCESSING';
  end if;

  -- 3. 開始から10分以内か
  if v_started < now() - interval '10 minutes' then
    return public.fail_import(p_import_id, 0, null, '処理が時間内に完了しませんでした')
           || jsonb_build_object('reason', 'TIMEOUT');
  end if;

  -- 4. 仮置きの件数が予定件数と一致するか
  select count(*) into v_staged from public.sales_staging where import_id = p_import_id;
  if v_staged <> p_row_count then
    return public.fail_import(p_import_id, 0, null, '保存の途中で件数が一致しませんでした')
           || jsonb_build_object('reason', 'COUNT_MISMATCH');
  end if;

  -- 5. 上限判定用ロック（行ロックのあと）を取り、DB総行数の上限を超えないか
  perform pg_advisory_xact_lock(230023);
  select count(*) into v_total from public.sales;
  if v_total + p_row_count > p_max_total_rows then
    return public.fail_import(p_import_id, 0, null, '登録できるデータ件数の上限を超えるため、登録できませんでした')
           || jsonb_build_object('reason', 'LIMIT_TOTAL_ROWS');
  end if;

  -- 6・7. 一括で移し、仮置きを削除して completed にする
  insert into public.sales (import_id, sale_date, category, staff, amount)
  select s.import_id, s.sale_date, s.category, s.staff, s.amount
    from public.sales_staging s
   where s.import_id = p_import_id
   order by s.line_no;

  delete from public.sales_staging where import_id = p_import_id;

  update public.imports
     set status = 'completed', row_count = p_row_count, completed_at = now()
   where id = p_import_id and status = 'processing';

  return public.import_status_json(p_import_id);
end;
$$;

-- ───────────────────────────────────────────────
-- 再確認：トークンが合えば状態を返す（処理はやり直さない）
create or replace function public.get_import_status(p_import_id uuid, p_token_hash text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_check_deadline timestamptz;
begin
  select i.check_deadline into v_check_deadline
    from public.imports i
   where i.id = p_import_id and i.token_hash = p_token_hash;
  if not found then
    raise exception using errcode = 'PT404', message = 'IMPORT_NOT_FOUND';
  end if;
  if now() > v_check_deadline then
    raise exception using errcode = 'PT410', message = 'CHECK_EXPIRED';
  end if;
  return public.import_status_json(p_import_id);
end;
$$;

-- ───────────────────────────────────────────────
-- 掃除：期限切れの登録を failed にし、仮データを削除して、削除すべき Storage のファイルの一覧を返す（9.6）
-- ほかの処理が使っている行は飛ばして次回に回す（for update skip locked）
create or replace function public.cleanup_imports()
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_expired   integer;
  v_timed_out integer;
  v_files     jsonb;
begin
  -- 開始期限（2時間）を過ぎた uploading
  update public.imports
     set status = 'failed', error_message = '開始期限を過ぎました。最初からやり直してください'
   where id in (select i.id from public.imports i
                 where i.status = 'uploading' and i.start_deadline <= now()
                   for update skip locked)
     and status = 'uploading';
  get diagnostics v_expired = row_count;

  -- 開始から10分を過ぎた processing（completed には触れない）
  update public.imports
     set status = 'failed', error_message = '処理が時間内に完了しませんでした'
   where id in (select i.id from public.imports i
                 where i.status = 'processing' and i.processing_started_at < now() - interval '10 minutes'
                   for update skip locked)
     and status = 'processing';
  get diagnostics v_timed_out = row_count;

  -- failed に残った仮データを削除する（failed は終わった状態なので、仮置きが追加されることはない）
  delete from public.sales_staging s
   using public.imports i
   where s.import_id = i.id and i.status = 'failed';

  -- 状態が確定した（failed・completed）のに、一時ファイルを削除していない登録
  select coalesce(jsonb_agg(jsonb_build_object('importId', i.id, 'storagePath', i.storage_path)), '[]'::jsonb)
    into v_files
    from public.imports i
   where i.status in ('failed', 'completed') and i.file_deleted_at is null;

  return jsonb_build_object('expired', v_expired, 'timedOut', v_timed_out, 'files', v_files);
end;
$$;

-- 一時ファイルを削除したことを記録する（状態が確定した登録だけが対象）
create or replace function public.mark_file_deleted(p_import_ids uuid[])
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.imports
     set file_deleted_at = now()
   where id = any (p_import_ids)
     and status in ('failed', 'completed')
     and file_deleted_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ───────────────────────────────────────────────
-- 権限：service_role だけが実行できる（PUBLIC・anon・authenticated からは外す。設計書 9.2）
revoke execute on function
  public.import_status_json(uuid),
  public.create_import(text, bigint, text, integer, integer, bigint),
  public.start_import(uuid, text, text),
  public.stage_sales(uuid, jsonb),
  public.fail_import(uuid, integer, jsonb, text),
  public.complete_import(uuid, integer, bigint),
  public.get_import_status(uuid, text),
  public.cleanup_imports(),
  public.mark_file_deleted(uuid[])
from public, anon, authenticated;

grant execute on function
  public.import_status_json(uuid),
  public.create_import(text, bigint, text, integer, integer, bigint),
  public.start_import(uuid, text, text),
  public.stage_sales(uuid, jsonb),
  public.fail_import(uuid, integer, jsonb, text),
  public.complete_import(uuid, integer, bigint),
  public.get_import_status(uuid, text),
  public.cleanup_imports(),
  public.mark_file_deleted(uuid[])
to service_role;

-- 0003_get_dashboard.sql：集計RPC（設計書 6章）
-- 適用方法：0002 のあとに、Supabase の SQL Editor に貼り付けて実行する（テスト用プロジェクト）
--
-- KPI・月次・カテゴリ別・担当者別・カテゴリ一覧・データ期間を、1つの SELECT 文でまとめて返す。
-- 1つの文は1つの時点のデータを見るので、途中で別の登録が確定しても結果は食い違わない（6.2）。
-- 金額は文字列で返す（合計に上限がないため。画面側で BigInt で整形する）。

create or replace function public.get_dashboard(
  p_start    date default null,  -- 開始日（その日を含む）。null は指定なし
  p_end      date default null,  -- 終了日（その日を含む）。null は指定なし
  p_category text default null   -- カテゴリ。null は「すべて」
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with filtered as (
    -- 期間とカテゴリの AND で絞り込んだ明細（以降の集計はすべてここから計算する）
    select s.sale_date, s.category, s.staff, s.amount
      from public.sales s
     where (p_start is null or s.sale_date >= p_start)
       and (p_end is null or s.sale_date <= p_end)
       and (p_category is null or s.category = p_category)
  ),
  kpi as (
    select coalesce(sum(f.amount), 0) as total, count(*) as cnt
      from filtered f
  ),
  data_range as (
    -- 登録済みの全データの最古日・最新日（絞り込みとは関係なく求める）
    select min(s.sale_date) as min_d, max(s.sale_date) as max_d
      from public.sales s
  ),
  months as (
    -- 表示期間の全月：指定された境界を優先し、未指定側は登録済みデータの最古月・最新月
    select gs::date as m
      from data_range r
     cross join lateral generate_series(
             date_trunc('month', coalesce(p_start, r.min_d)::timestamp),
             date_trunc('month', coalesce(p_end, r.max_d)::timestamp),
             interval '1 month') as gs
  ),
  month_totals as (
    select date_trunc('month', f.sale_date::timestamp)::date as m, sum(f.amount) as total
      from filtered f
     group by 1
  ),
  category_totals as (
    select f.category as name, sum(f.amount) as total
      from filtered f
     group by f.category
  ),
  staff_totals as (
    select f.staff as name, sum(f.amount) as total
      from filtered f
     group by f.staff
  )
  select jsonb_build_object(
    'kpi', jsonb_build_object(
      'total', k.total::text,
      'count', k.cnt,
      -- 平均は四捨五入（金額は0以上なので round と同じ結果）。0件なら '0'
      'average', case when k.cnt = 0 then '0' else round(k.total::numeric / k.cnt)::text end
    ),
    -- 該当0件なら、グラフは空状態（空配列）
    'monthly', case when k.cnt = 0 then '[]'::jsonb else coalesce(
      (select jsonb_agg(
                jsonb_build_object('month', to_char(mo.m, 'YYYY-MM'),
                                   'total', coalesce(mt.total, 0)::text)
                order by mo.m)
         from months mo
         left join month_totals mt on mt.m = mo.m),
      '[]'::jsonb) end,
    -- 合計の降順。同額は名称のコードポイント順（COLLATE "C"）
    'byCategory', coalesce(
      (select jsonb_agg(jsonb_build_object('name', c.name, 'total', c.total::text)
                        order by c.total desc, c.name collate "C")
         from category_totals c),
      '[]'::jsonb),
    'byStaff', coalesce(
      (select jsonb_agg(jsonb_build_object('name', st.name, 'total', st.total::text)
                        order by st.total desc, st.name collate "C")
         from staff_totals st),
      '[]'::jsonb),
    -- カテゴリの選択肢は、登録済みの全データから取得する（期間では絞らない）
    'categories', coalesce(
      (select jsonb_agg(d.category order by d.category collate "C")
         from (select distinct s.category from public.sales s) d),
      '[]'::jsonb),
    'dataRange', (
      select case when r.min_d is null then null
                  else jsonb_build_object('from', to_char(r.min_d, 'YYYY-MM'),
                                          'to', to_char(r.max_d, 'YYYY-MM')) end
        from data_range r)
  )
  from kpi k;
$$;

-- 権限：service_role だけが実行できる（PUBLIC・anon・authenticated からは外す。設計書 9.2）
revoke execute on function public.get_dashboard(date, date, text) from public, anon, authenticated;
grant execute on function public.get_dashboard(date, date, text) to service_role;

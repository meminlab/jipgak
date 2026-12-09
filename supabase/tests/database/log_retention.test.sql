-- 로그 보존 테스트 (BANB-153). 실행: npm run db:test (로컬 Supabase 필요)
-- 기준 시각을 2020-06-01 로 넘겨 2020년 테스트 행만 "오래된 행"이 되게 한다(로컬의 2026년 행은 건드리지 않음).
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists pg_cron;

select plan(23);

-- ---------------------------------------------------------------------------
-- 권한: pg_cron(postgres) 전용
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.prune_ops_logs(timestamptz)', 'execute'), 'anon 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.prune_ops_logs(timestamptz)', 'execute'), 'authenticated 실행 불가');
select ok(not has_function_privilege('service_role', 'public.prune_ops_logs(timestamptz)', 'execute'), 'service_role 실행 불가');

-- ---------------------------------------------------------------------------
-- 테스트 행 (recorded_at 는 UTC. 서울 날짜 = UTC + 9)
-- ---------------------------------------------------------------------------
create temp table t_rows (tag text primary key, id bigint);

with ins as (
  insert into public.ops_metrics (recorded_at, job, db_size_bytes, detail)
  values
    -- 서울 2020-01-10: 날짜 run 3행 → 가장 큰 B 만 남음
    ('2020-01-10 03:00+00', 't_job',   100, '{"run":"2020-01-10","done":["a"]}'),          -- A 지움
    ('2020-01-10 04:00+00', 't_job',   300, '{"run":"2020-01-10"}'),                        -- B 남김(그날 최대)
    ('2020-01-10 05:00+00', 't_job',  null, null),                                          -- C 지움(크기 없음)
    -- 서울 2020-01-11: 진행 상태(history)는 크기와 상관없이 남김
    ('2020-01-11 03:00+00', 't_hist',   50, '{"run":"history","done":["x"],"calls":3}'),    -- D 남김(영구 run)
    ('2020-01-11 04:00+00', 't_job',   200, '{"run":"manual:2020-01-11"}'),                 -- E 남김(그날 최대)
    ('2020-01-11 05:00+00', 't_kapt',   10, '{"run":"2020-01","complete":true}'),           -- F 지움(월 run)
    -- 서울 2020-01-12
    ('2020-01-12 03:00+00', 't_ratio',   5, '{"complete":true}'),                           -- G 남김(run 없는 완료 표시, 그날 최대)
    ('2020-01-12 04:00+00', 't_ratio',   1, '{"complete":false}'),                          -- H 지움
    ('2020-01-12 05:00+00', 't_daily',   2, '{"run":"2020-01-12","complete":true}'),        -- K2 지움(날짜 run 의 완료는 그날만 의미)
    ('2020-01-12 06:00+00', 't_kapt',    1, '{"run":"heating-backfill","cursor":"A1"}'),    -- K 남김(영구 run)
    ('2020-01-12 14:00+00', 't_job',     4, '{"run":"2020-01-12"}'),                        -- J 지움(서울 23:00, 01-12 최대는 G)
    -- 서울 2020-01-13 00:30 (UTC 로는 01-12)
    ('2020-01-12 15:30+00', 't_job',   400, '{"run":"2020-01-13"}'),                        -- I 남김(서울 01-13 최대)
    -- 90일 안
    ('2020-05-20 03:00+00', 't_job',  null, '{"run":"2020-05-20"}')                         -- L 남김(최근)
  returning id, recorded_at, db_size_bytes
)
insert into t_rows
select case (row_number() over (order by id))::int
         when 1 then 'A' when 2 then 'B' when 3 then 'C' when 4 then 'D' when 5 then 'E' when 6 then 'F'
         when 7 then 'G' when 8 then 'H' when 9 then 'K2' when 10 then 'K' when 11 then 'J' when 12 then 'I'
         else 'L' end,
       id
from ins;

-- cron 실행 기록: 15일 전 2건, 13일 전 1건
insert into cron.job_run_details (jobid, runid, job_pid, database, username, command, status, return_message, start_time, end_time)
values
  (999901, 99990001, 0, 'postgres', 'postgres', 'select 1', 'succeeded', '1 row', timestamptz '2020-06-01 00:00+00' - interval '15 days', timestamptz '2020-06-01 00:00+00' - interval '15 days'),
  (999901, 99990002, 0, 'postgres', 'postgres', 'select 1', 'failed',    'err',   timestamptz '2020-06-01 00:00+00' - interval '15 days', null),
  (999901, 99990003, 0, 'postgres', 'postgres', 'select 1', 'succeeded', '1 row', timestamptz '2020-06-01 00:00+00' - interval '13 days', timestamptz '2020-06-01 00:00+00' - interval '13 days');

create temp table t_result as select public.prune_ops_logs(timestamptz '2020-06-01 00:00+00') as r;

-- ---------------------------------------------------------------------------
-- ops_metrics
-- ---------------------------------------------------------------------------
create temp view t_left as select tag from t_rows where id in (select id from public.ops_metrics);

select ok(not exists (select 1 from t_left where tag = 'A'), 'A: 그날 최대가 아닌 날짜 run 행은 지움');
select ok(exists (select 1 from t_left where tag = 'B'), 'B: 그날 db_size_bytes 최대 행은 남김(크기 추이)');
select ok(not exists (select 1 from t_left where tag = 'C'), 'C: 크기 없는 오래된 행은 지움');
select ok(exists (select 1 from t_left where tag = 'D'), 'D: 영구 run(history) 진행 상태는 남김');
select ok(exists (select 1 from t_left where tag = 'E'), 'E: manual run 이라도 그날 최대면 남김');
select ok(not exists (select 1 from t_left where tag = 'F'), 'F: kapt 월 run(YYYY-MM) 행은 지움');
select ok(exists (select 1 from t_left where tag = 'G'), 'G: run 없는 완료 표시(ratio_collect 완료)는 남김');
select ok(not exists (select 1 from t_left where tag = 'H'), 'H: run 없는 미완료 행은 지움');
select ok(not exists (select 1 from t_left where tag = 'K2'), 'K2: 날짜 run 의 완료 표시는 지움');
select ok(exists (select 1 from t_left where tag = 'K'), 'K: heating-backfill 진행 상태는 남김');
select ok(not exists (select 1 from t_left where tag = 'J'), 'J: 서울 날짜 기준으로 그날 최대가 아니면 지움');
select ok(exists (select 1 from t_left where tag = 'I'), 'I: 서울 날짜(UTC+9)로 하루를 나눔');
select ok(exists (select 1 from t_left where tag = 'L'), 'L: 90일 안 행은 그대로');
select is((select (r ->> 'ops_metrics_deleted')::int from t_result), 6, '지운 ops_metrics 행 수 = 6');
select is((select (r ->> 'ops_keep_from')::timestamptz from t_result), timestamptz '2020-03-03 00:00+00', 'ops 보존 시작 = 기준 - 90일');

-- ---------------------------------------------------------------------------
-- cron.job_run_details
-- ---------------------------------------------------------------------------
select is((select count(*)::int from cron.job_run_details where jobid = 999901), 1, '14일 지난 실행 기록 2건은 지우고 13일 전 1건만 남음');
select is((select runid from cron.job_run_details where jobid = 999901), 99990003::bigint, '남은 것은 13일 전 기록');
select is((select (r ->> 'cron_keep_from')::timestamptz from t_result), timestamptz '2020-05-18 00:00+00', 'cron 보존 시작 = 기준 - 14일');

-- ---------------------------------------------------------------------------
-- 다시 돌려도 더 지우지 않음 + cron 명령 형태로 기록
-- ---------------------------------------------------------------------------
select is((public.prune_ops_logs(timestamptz '2020-06-01 00:00+00') ->> 'ops_metrics_deleted')::int, 0, '두 번째 실행은 0행');
create temp table t_log as
  select public.log_ops_metric('log_prune', null, null, 0, public.prune_ops_logs(timestamptz '2020-06-01 00:00+00')) as id;
select is((select job || ':' || (detail ->> 'ops_metrics_deleted') || ':' || (db_size_bytes > 0)::text
           from public.ops_metrics where id = (select id from t_log)),
          'log_prune:0:true', 'cron 명령(log_ops_metric + prune_ops_logs)이 log_prune 행을 DB 크기와 함께 남김');

select * from finish();
rollback;

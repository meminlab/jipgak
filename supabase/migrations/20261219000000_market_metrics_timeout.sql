-- 시장 지표 일일 갱신 cron 시간 제한 10분 — BANB-132 (2026-12-05)
--
-- 증상: refresh-market-metrics-daily(jobid 14) 첫 실행(12-05 08:00 KST)이 statement timeout 으로 실패.
--   운영 DB 기본 statement_timeout 이 2분인데, 갱신은 142초(전고점 단계 118초)가 걸린다.
-- 수정: 이 cron 명령에만 `set local statement_timeout = '10min'` 을 앞에 붙인다.
--   역할·DB 기본값은 그대로 둔다.
--   함수에 `set statement_timeout` 을 붙이는 방법은 쓰지 않는다: 제한 시간은 바깥 문장이 시작할 때 정해져서
--   함수 안에서 바꿔도 그 호출에는 적용되지 않는다(PG 17 에서 확인).
--   한 명령에 문장이 여럿이면 문장마다 제한을 따로 재고(PG 13+), 묶음이 한 트랜잭션이라 `set local` 은 이 실행에만 적용된다.
-- 같은 명령은 supabase/scripts/schedule_market_metrics.sql 에도 있다(다시 등록할 때 쓰는 원본). 둘을 같이 고친다.
-- 로컬처럼 pg_cron 이나 이 작업이 없는 DB 에서는 아무것도 하지 않는다.

do $do$
declare
  v_jobid bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;

  execute $q$select jobid from cron.job where jobname = 'refresh-market-metrics-daily'$q$ into v_jobid;
  if v_jobid is null then
    return;
  end if;

  execute 'select cron.alter_job(job_id := $1, command := $2)'
    using v_jobid,
      $cmd$set local statement_timeout = '10min';
    select public.log_ops_metric('market_metrics', null, (r ->> 'rows_written')::integer, 0, r)
    from (select public.refresh_area_market_metrics((now() at time zone 'Asia/Seoul')::date) as r) x$cmd$;
end
$do$;

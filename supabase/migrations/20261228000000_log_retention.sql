-- 로그 보존 기간 (BANB-153, 부모 BANB-151 "DB 용량 확보")
--
-- 쌓이기만 하던 로그 두 곳에 보존 기간을 둔다. 매일 pg_cron 이 prune_ops_logs() 를 1회 부른다
-- (등록: supabase/scripts/schedule_log_retention.sql).
--   1. cron.job_run_details : 최근 14일만 남긴다(기획 결정: 실패 추적에는 2주면 충분).
--   2. ops_metrics          : 최근 90일은 그대로. 90일 지난 행은 아래 둘만 남긴다.
--      a. 하루(서울 날짜) 1행 = 그날 db_size_bytes 가 가장 큰 행 → DB 크기 추이 보존.
--      b. 진행 상태 행 → 지우면 다 끝난 수집이 처음부터 다시 돈다(외부 API 한도 소모).
--         ops_metrics 는 로그이면서 Edge Function 의 진행 기록이다(collect-trades·sync-complexes·collect-ratios 가 읽음).
--         - 날짜가 아닌 run(init·history·heating-backfill 등)의 모든 행: done 목록·cursor·누적 호출 수를 합쳐 읽는다.
--         - run 이 없는 완료 표시(detail.complete = true, 예: ratio_collect 전체 수집 완료).
--         날짜 run(YYYY-MM-DD, kapt 월 run YYYY-MM, manual:날짜)은 그날·그달에만 읽으므로 90일 뒤에는 지워도 된다.
--   net._http_response 는 pg_net 이 스스로 지운다(pg_net.ttl = 6 hours, 운영 확인 2026-12-09). 여기서 다루지 않는다.
--
-- 함수는 pg_cron(postgres 역할)만 부른다. anon·authenticated·service_role 실행 불가.
-- pg_cron 이 없는 DB(로컬)에서도 함수가 돌도록 cron.job_run_details 는 있을 때만 지운다.

create function public.prune_ops_logs(p_now timestamptz default now())
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_cron_cut timestamptz := p_now - interval '14 days';
  v_ops_cut  timestamptz := p_now - interval '90 days';
  v_cron     integer := 0;
  v_ops      integer := 0;
begin
  if to_regclass('cron.job_run_details') is not null then
    execute 'delete from cron.job_run_details where start_time < $1' using v_cron_cut;
    get diagnostics v_cron = row_count;
  end if;

  with old as (
    select id,
           db_size_bytes,
           (recorded_at at time zone 'Asia/Seoul')::date as d,
           detail ->> 'run' as run,
           coalesce(detail ->> 'complete' = 'true', false) as is_complete
    from public.ops_metrics
    where recorded_at < v_ops_cut
  ),
  day_peak as (
    select distinct on (d) id
    from old
    where db_size_bytes is not null
    order by d, db_size_bytes desc, id
  )
  delete from public.ops_metrics m
  using old
  where m.id = old.id
    and old.id not in (select id from day_peak)
    and not (old.run is not null and old.run !~ '^([0-9]{4}-[0-9]{2}(-[0-9]{2})?|manual:.*)$')
    and not (old.run is null and old.is_complete);
  get diagnostics v_ops = row_count;

  return jsonb_build_object(
    'cron_run_details_deleted', v_cron,
    'cron_keep_from', v_cron_cut,
    'ops_metrics_deleted', v_ops,
    'ops_keep_from', v_ops_cut);
end;
$$;

comment on function public.prune_ops_logs(timestamptz) is
  '로그 보존(BANB-153): cron.job_run_details 14일, ops_metrics 90일(지난 행은 하루 최대 DB 크기 1행 + 진행 상태 행만 남김). pg_cron 매일 1회, 결과는 ops_metrics(job=log_prune).';

revoke all on function public.prune_ops_logs(timestamptz) from public, anon, authenticated, service_role;

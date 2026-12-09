-- 로그 보존 cron 등록 (BANB-153). 운영 DB 에 한 번만 실행한다(마이그레이션 20261228000000_log_retention.sql 적용 뒤).
--
-- 매일 02:15 KST (UTC 17:15): 수집·재계산 cron 이 없는 시간. sync-complexes(10분마다 정각 기준)와 분이 겹치지 않는다.
-- cron.job_run_details 14일, ops_metrics 90일(지난 행은 하루 최대 DB 크기 1행 + 진행 상태 행만 남김). 규칙은 마이그레이션 주석 참고.
-- 결과는 ops_metrics(job = 'log_prune') 에 남는다: detail = 지운 행 수·보존 시작 시각. 이 행이 DB 크기 추이의 하루 1점도 된다.
-- 시간은 UTC. 한국시간 = UTC + 9.

create extension if not exists pg_cron;

select cron.schedule('prune-ops-logs-daily', '15 17 * * *',
  $$select public.log_ops_metric('log_prune', null, null, 0, public.prune_ops_logs())$$);

-- 확인: select jobid, jobname, schedule, active from cron.job where jobname = 'prune-ops-logs-daily';
-- 해제: select cron.unschedule('prune-ops-logs-daily');

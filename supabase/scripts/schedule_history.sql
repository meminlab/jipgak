-- 2006~2019 백필 cron 등록 (BANB-71). 운영 DB 에 한 번만 실행한다. 절차는 docs/ops-collect.md "2006~2019 백필".
-- 선행: schedule_collect.sql 의 Vault 비밀 2개(collect_trades_url, collect_trades_cron_secret)가 등록돼 있어야 한다.
--
-- 15분마다 부르지만 함수가 스스로 조건을 확인한다(조건이 안 되면 API 를 부르지 않고 바로 끝난다).
--   7년 적재 완료 → 오늘 일일 수집 완료 → 오늘 RTMS 호출 합계 < 8,000 → 백필 누적 < 14,000
-- 끝나면(ops_metrics job=trades_history 에 complete: true) 아래 두 job 을 해제한다.
-- 15분마다 (BANB-66 디스크 I/O 경고 대응, 2026-12-02: 5분 → 15분)
select cron.schedule('collect-trades-history', '*/15 * * * *',
  $$select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"history","pageSize":5000,"maxItems":15000}'::jsonb,
     timeout_milliseconds := 150000)$$);

-- 반기 마감: 15분마다(수집과 겹치지 않게 7분 늦게) 다 받은 반기를 1개씩 요약으로 옮기고 임시 보관분을 지운다.
-- pg_cron 은 postgres 역할로 돌아 PostgREST 의 8초 제한을 받지 않는다(반기 1개 운영 28~51초, 2026-12-04).
-- 모든 반기가 끝나면 함수가 완료 기록(job=trades_history, run=history, complete)을 남긴다. 그 뒤 두 job 을 해제한다:
--   select cron.unschedule('collect-trades-history'); select cron.unschedule('finalize-history-halves');
select cron.schedule('finalize-history-halves', '7,22,37,52 * * * *',
  $$select public.log_ops_metric('history_finalize', null, null, 0, r)
    from (select public.finalize_completed_history_halves((now() at time zone 'Asia/Seoul')::date) as r) s
    where jsonb_array_length(r -> 'finalized') > 0 or (r ->> 'all_done')::boolean$$);

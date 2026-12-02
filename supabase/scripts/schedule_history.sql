-- 2006~2019 백필 cron 등록 (BANB-71). 운영 DB 에 한 번만 실행한다. 절차는 docs/ops-collect.md "2006~2019 백필".
-- 선행: schedule_collect.sql 의 Vault 비밀 2개(collect_trades_url, collect_trades_cron_secret)가 등록돼 있어야 한다.
--
-- 15분마다 부르지만 함수가 스스로 조건을 확인한다(조건이 안 되면 API 를 부르지 않고 바로 끝난다).
--   7년 적재 완료 → 오늘 일일 수집 완료 → 오늘 RTMS 호출 합계 < 8,000 → 백필 누적 < 14,000
-- 끝나면(ops_metrics job=trades_history 에 complete: true) 해제한다: select cron.unschedule('collect-trades-history');
-- 15분마다 (BANB-66 디스크 I/O 경고 대응, 2026-12-02: 5분 → 15분)
select cron.schedule('collect-trades-history', '*/15 * * * *',
  $$select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"history"}'::jsonb,
     timeout_milliseconds := 150000)$$);

-- 전월세 수집 cron 등록 (BANB-98). 운영 DB 에 한 번만 실행한다. 절차는 docs/ops-collect.md "전월세 (BANB-98)".
-- 선행: schedule_collect.sql 의 Vault 비밀 2개(collect_trades_url, collect_trades_cron_secret) — 같은 collect-trades 함수를 부른다.
-- 등록 시점: BANB-71 백필 완료 기록(ops_metrics job=trades_history, run=history, complete) 뒤. 함수도 같은 조건을 다시 확인한다.
--
-- 시간은 UTC. 한국시간 = UTC + 9.

-- 1) 최초 7개월 적재: 15분마다, 호출 1번에 15,000건까지(BANB-66 디스크 I/O 방식).
--    함수가 BANB-71 완료·오늘 매매 일일 수집 완료·하루 전월세 호출 < 8,000 을 확인하고, 안 되면 API 를 부르지 않고 끝난다.
--    끝나면(ops_metrics job=rents_backfill, run=init, complete) 스스로 해제한다. 첫 문장은 완료 후에만, 둘째 문장은 완료 전에만 실행된다.
select cron.schedule('collect-rents-backfill', '*/15 * * * *',
  $$select cron.unschedule('collect-rents-backfill')
    where exists (select 1 from public.ops_metrics
                  where job = 'rents_backfill' and detail ->> 'run' = 'init' and detail ->> 'complete' = 'true');
    select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"rent_backfill","maxItems":15000}'::jsonb,
     timeout_milliseconds := 150000)
    where not exists (select 1 from public.ops_metrics
                      where job = 'rents_backfill' and detail ->> 'run' = 'init' and detail ->> 'complete' = 'true')$$);

-- 2) 일일 갱신(최근 3개월): 매일 06:00~07:50 KST 10분마다. 매매 일일 수집(04:00~05:50) 뒤.
--    함수가 최초 적재 완료·오늘 매매 일일 수집 완료를 확인한다. 그날 끝났으면 바로 반환한다.
select cron.schedule('collect-rents-daily', '*/10 21-22 * * *',
  $$select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"rent_daily","maxItems":15000}'::jsonb,
     timeout_milliseconds := 150000)$$);

-- 3) 7개월 지난 원본 삭제 + 창 밀림 재계산: 매일 08:30 KST (UTC 23:30). 일일 갱신 뒤.
select cron.schedule('refresh-rent-window-daily', '30 23 * * *',
  $$select public.log_ops_metric('rent_window', null, null, 0, public.refresh_rent_window((now() at time zone 'Asia/Seoul')::date))$$);

-- 실거래 수집 cron 등록 (BANB-66). 운영 DB 에 한 번만 실행한다. 마이그레이션이 아닌 이유: 프로젝트별 URL·비밀값을
-- Vault 에 먼저 넣어야 하고, 로컬 개발 DB 에서는 돌 필요가 없기 때문이다. 절차는 docs/ops-collect.md.
--
-- 선행: Vault 비밀 2개 (값은 커밋·댓글 금지)
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/collect-trades', 'collect_trades_url');
--   select vault.create_secret('<CRON_SECRET 과 같은 값>', 'collect_trades_cron_secret');
--
-- 시간은 UTC. 한국시간 = UTC + 9.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 일일 갱신: 매일 04:00~05:50 KST 10분마다. 한 번에 다 못 끝내면 다음 호출이 이어 받고, 끝났으면 바로 반환한다.
select cron.schedule('collect-trades-daily', '*/10 19-20 * * *',
  $$select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"daily"}'::jsonb,
     timeout_milliseconds := 150000)$$);

-- 최초 7년 적재: 15분마다, 호출 1번에 15,000건까지 (BANB-66 디스크 I/O 경고 대응, 2026-12-02).
--   5분·25,000건이던 것을 줄여 쓰기(WAL)가 한꺼번에 몰리지 않게 한다.
--   끝나면(ops_metrics 에 complete) 스스로 해제한다. 첫 문장은 완료 후에만, 둘째 문장은 완료 전에만 실행된다.
select cron.schedule('collect-trades-backfill', '*/15 * * * *',
  $$select cron.unschedule('collect-trades-backfill')
    where exists (select 1 from public.ops_metrics
                  where job = 'trades_backfill' and detail ->> 'run' = 'init' and detail ->> 'complete' = 'true');
    select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"backfill","maxItems":15000}'::jsonb,
     timeout_milliseconds := 150000)
    where not exists (select 1 from public.ops_metrics
                      where job = 'trades_backfill' and detail ->> 'run' = 'init' and detail ->> 'complete' = 'true')$$);

-- 6개월 최저·최고 재계산: 매일 06:00 KST (UTC 21:00). 수집 성공 여부와 상관없이 날짜가 바뀌면 창이 밀리므로 따로 돈다.
select cron.schedule('refresh-6m-window-daily', '0 21 * * *',
  $$select public.log_ops_metric('refresh_6m', null, public.refresh_6m_window((now() at time zone 'Asia/Seoul')::date), 0, null)$$);

-- 월 1회 이관·삭제: 매월 2일 03:00 KST (UTC 1일 18:00)
select cron.schedule('archive-trades-monthly', '0 18 1 * *',
  $$select public.log_ops_metric('trades_archive', null, null, 0, public.archive_trades((now() at time zone 'Asia/Seoul')::date))$$);

-- 단지 동기화 cron 등록 (BANB-67). 운영 DB 에 한 번만 실행한다. 절차는 docs/ops-complexes.md.
--
-- 선행: Vault 비밀 1개 추가 (값은 커밋·댓글 금지). CRON_SECRET 은 collect-trades 와 같은 값이라 기존 Vault 비밀을 같이 쓴다.
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/sync-complexes', 'sync_complexes_url');
--
-- 10분마다 auto 모드로 부른다. 할 일이 없으면 함수가 바로 끝난다(ops_metrics 에도 남기지 않음).
--   * 이번 달 K-apt 동기화가 안 끝났으면 이어서 받는다(약 1만 단지 × 2회 호출, 여러 번에 나눠서).
--   * 새 실거래 단지(pending)가 생기면 매칭한다.
--   * 좌표 없는 단지를 카카오 주소검색으로 변환한다.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('sync-complexes', '*/10 * * * *',
  $$select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'sync_complexes_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"auto"}'::jsonb,
     timeout_milliseconds := 150000)$$);

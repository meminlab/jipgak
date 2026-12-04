-- 용적률·건폐율 수집 cron 등록 (BANB-107). 운영 DB 에 한 번만 실행한다. 절차는 docs/ops-ratios.md.
--
-- 선행: Vault 비밀 1개 추가 (값은 커밋·댓글 금지). CRON_SECRET 은 collect-trades 와 같은 값이라 기존 Vault 비밀을 같이 쓴다.
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/collect-ratios', 'collect_ratios_url');
--
-- 시간은 UTC. 한국시간 = UTC + 9. 두 cron 은 분이 겹치지 않게 둔다(같은 단지를 동시에 부르지 않게).

-- 1) 전체 단지 1회 수집: 10분마다, 한 번에 약 100초(BANB-66 묶음 처리 방식).
--    실측(12-04 로컬→실제 API): 호출 1건 약 2초(응답 대기), 한 번에 약 50호출·26단지. 10분마다면 하루 약 7,200호출 여력이라
--    하루 상한 6,000건이 먼저 닿는다(약 3,100단지/일 → 전체 약 6일). 15분마다면 약 4,800호출/일로 7~8일 걸린다.
--    호출을 기다리는 시간이 대부분이라 DB 쓰기는 한 번에 단지 약 26행 update + ops_metrics 1행이다.
--    함수가 하루 상한(이 수집 6,000 / 공급면적과 합쳐 8,000)을 확인하고, 닿으면 API 를 부르지 않고 끝난다.
--    끝나면(ops_metrics job=ratio_collect, complete) 스스로 해제한다. 첫 문장은 완료 후에만, 둘째 문장은 완료 전에만 실행된다.
select cron.schedule('collect-ratios-backfill', '5,15,25,35,45,55 * * * *',
  $$select cron.unschedule('collect-ratios-backfill')
    where exists (select 1 from public.ops_metrics
                  where job = 'ratio_collect' and detail ->> 'complete' = 'true');
    select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_ratios_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"backfill"}'::jsonb,
     timeout_milliseconds := 150000)
    where not exists (select 1 from public.ops_metrics
                      where job = 'ratio_collect' and detail ->> 'complete' = 'true')$$);

-- 2) 새 단지 + 오류로 남은 단지: 매일 09:00·09:30 KST(2회, 한 번에 약 26단지). 전체 수집이 끝난 뒤에도 남는 경로.
--    분을 1)과 겹치지 않게 둔다(1이 :05에 시작하므로 :00 실행은 그 전에 끝난다).
--    새 단지는 매매 일일 수집(04:00~05:50 KST)이 만든다. 할 일이 없으면 API 를 부르지 않고 끝난다(기록도 없음).
select cron.schedule('collect-ratios-daily', '0,30 0 * * *',
  $$select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_ratios_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"daily"}'::jsonb,
     timeout_milliseconds := 150000)$$);

-- 용적률·건폐율 수집 cron 등록 (BANB-107). 운영 DB 에 한 번만 실행한다. 절차는 docs/ops-ratios.md.
--
-- 선행: Vault 비밀 1개 추가 (값은 커밋·댓글 금지). CRON_SECRET 은 collect-trades 와 같은 값이라 기존 Vault 비밀을 같이 쓴다.
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/collect-ratios', 'collect_ratios_url');
--
-- 시간은 UTC. 한국시간 = UTC + 9. 두 cron 은 분이 겹치지 않게 둔다(같은 단지를 동시에 부르지 않게).

-- 1) 전체 단지 1회 수집: 5분마다, 한 번에 약 100초(BANB-66 묶음 처리 방식).
--    운영 실측(12-04 첫 2회): 호출 1건 약 3.3초(빈 본문 재시도 포함), 한 번에 약 31호출·9단지, 단지당 약 3.4호출.
--    10분마다면 하루 약 4,500호출(약 14일)이라 5분마다로 바꿨다(12-04). 하루 상한 6,000건이 먼저 닿는다 → 약 1,750단지/일, 전체 약 11일 [추정].
--    분은 2,7,…,57 이라 2) 의 :00·:30 실행과 겹치지 않는다. DB 쓰기는 한 번에 단지 약 10행 update + ops_metrics 1행이다.
select cron.schedule('collect-ratios-backfill', '2-57/5 * * * *',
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
--    분을 1)과 겹치지 않게 둔다(1은 :57에 시작해 :59쯤 끝나고, 다음은 :02).
--    새 단지는 매매 일일 수집(04:00~05:50 KST)이 만든다. 할 일이 없으면 API 를 부르지 않고 끝난다(기록도 없음).
select cron.schedule('collect-ratios-daily', '0,30 0 * * *',
  $$select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'collect_ratios_url'),
     headers := jsonb_build_object('content-type', 'application/json',
       'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'collect_trades_cron_secret')),
     body := '{"mode":"daily"}'::jsonb,
     timeout_milliseconds := 150000)$$);

-- 추천 시장 지표 일일 갱신 cron 등록 (BANB-128). 운영 DB 에 한 번만 실행한다(마이그레이션 적용 뒤). 절차·확인은 docs/ops-recommend.md.
--
-- 매일 08:00 KST (UTC 23:00): 실거래 일일 수집(04:00~05:50)·6개월 창(06:00)·전월세 수집(06:00~07:50)이 끝난 뒤.
--   반기 요약 확정(15분마다)과 겹쳐도 읽기만 하므로 상관없다. 운영 실측 60~107초(2026-12-04, 두 번 잼).
-- 결과는 ops_metrics(job = 'market_metrics') 에 남는다: upserted_count = 쓴 행 수, detail = 단계별 시간·판정 수·표 크기.
-- 시간은 UTC. 한국시간 = UTC + 9.

create extension if not exists pg_cron;

select cron.schedule('refresh-market-metrics-daily', '0 23 * * *',
  $$select public.log_ops_metric('market_metrics', null, (r ->> 'rows_written')::integer, 0, r)
    from (select public.refresh_area_market_metrics((now() at time zone 'Asia/Seoul')::date) as r) x$$);

-- 해제: select cron.unschedule('refresh-market-metrics-daily');

-- 수집 Edge Function(service_role)이 직접 읽는 테이블 권한 — BANB-66
-- 클라우드 프로젝트는 새 테이블을 Data API 역할에 자동으로 열지 않는다(auto_expose_new_tables = false).
-- 그래서 service_role 도 명시적으로 GRANT 해야 한다. 쓰기는 security definer 함수(ingest_trades 등)로만 한다.
--   sigungu_codes : 수집 대상 시군구 목록 조회
--   ops_metrics   : 같은 run 의 진행 상태(done) 조회
grant select on public.sigungu_codes to service_role;
grant select on public.ops_metrics to service_role;

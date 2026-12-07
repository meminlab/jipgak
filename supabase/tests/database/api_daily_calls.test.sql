-- 외부 API 하루 호출 수 기록 테스트 (BANB-134, QA X-10·X-11·Q-02·Q-04·Q-05·Q-12). 실행: npm run db:test (로컬 Supabase 필요)
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

-- ---------------------------------------------------------------------------
-- 형태: 날짜·API·호출 수·소진 시각뿐(X-11)
-- ---------------------------------------------------------------------------
select columns_are('public', 'api_daily_calls', array['day', 'api', 'calls', 'quota_exhausted_at', 'updated_at'],
  '컬럼은 날짜·API·호출 수·소진 시각·갱신 시각뿐(단지·근무지·분·좌표·사용자 없음)');
select col_is_pk('public', 'api_daily_calls', array['day', 'api'], '기본키 (날짜, API)');
select ok((select relrowsecurity from pg_class where oid = 'public.api_daily_calls'::regclass), 'RLS 켬');

-- ---------------------------------------------------------------------------
-- 권한: service_role 전용(X-10)
-- ---------------------------------------------------------------------------
select ok(not has_table_privilege('anon', 'public.api_daily_calls', 'select'), 'anon select 권한 없음');
select ok(not has_table_privilege('authenticated', 'public.api_daily_calls', 'select'), 'authenticated select 권한 없음');
select ok(not has_table_privilege('authenticated', 'public.api_daily_calls', 'insert'), 'authenticated insert 권한 없음');
select ok(not has_table_privilege('authenticated', 'public.api_daily_calls', 'update'), 'authenticated update 권한 없음');
select ok(has_table_privilege('service_role', 'public.api_daily_calls', 'update'), 'service_role 쓰기 가능');
select ok(not has_function_privilege('anon', 'public.claim_api_call(text, date, integer)', 'execute'), 'anon 은 claim 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.claim_api_call(text, date, integer)', 'execute'), 'authenticated 는 claim 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.mark_api_quota_exhausted(text, date)', 'execute'), 'authenticated 는 소진 표시 불가');
select ok(has_function_privilege('service_role', 'public.claim_api_call(text, date, integer)', 'execute'), 'service_role 은 claim 실행 가능');
select ok(has_column_privilege('service_role', 'public.complexes', 'lat', 'select'), 'service_role 은 단지 좌표 읽기 가능(출발·동 중심)');
select ok(not has_column_privilege('service_role', 'public.complexes', 'name', 'select'), 'service_role 단지 읽기는 좌표·코드 칸만');

set local role authenticated;
select throws_ok($$select * from public.api_daily_calls$$, '42501', null, 'authenticated: 읽기 거부');
reset role;

-- ---------------------------------------------------------------------------
-- claim: 상한·+1(Q-04·Q-05)
-- ---------------------------------------------------------------------------
select is(public.claim_api_call('t_api', date '2026-12-07', 2) ->> 'calls', '1', '첫 건 → calls 1');
select is(public.claim_api_call('t_api', date '2026-12-07', 2) -> 'granted', 'true'::jsonb, '상한 2 안 → 받음');
select is(public.claim_api_call('t_api', date '2026-12-07', 2) -> 'reason', '"cap"'::jsonb, '상한에 닿으면 cap');
select is((select calls from public.api_daily_calls where day = '2026-12-07' and api = 't_api'), 2, '상한에 막힌 시도는 세지 않음(CQ8)');

insert into public.api_daily_calls (day, api, calls) values ('2026-12-08', 't_799', 799);
select is(public.claim_api_call('t_799', date '2026-12-08', 800) -> 'granted', 'true'::jsonb, '799 → 받음');
select is(public.claim_api_call('t_799', date '2026-12-08', 800) -> 'reason', '"cap"'::jsonb, '800 → cap');
select is((select calls from public.api_daily_calls where day = '2026-12-08' and api = 't_799'), 800, 'calls 800 에서 멈춤');

-- ---------------------------------------------------------------------------
-- 소진 표시(Q-01·Q-02·Q-03·Q-12)
-- ---------------------------------------------------------------------------
do $$ begin perform public.mark_api_quota_exhausted('t_api', date '2026-12-09'); end $$;
select is(public.claim_api_call('t_api', date '2026-12-09', 800) -> 'reason', '"quota"'::jsonb, '소진 표시 뒤 같은 날 → quota');
select is((select calls from public.api_daily_calls where day = '2026-12-09' and api = 't_api'), 0, 'quota 면 calls 늘지 않음');
select is(public.claim_api_call('t_api', date '2026-12-10', 800) -> 'granted', 'true'::jsonb, '다음 날은 다시 받음(날짜별)');

update public.api_daily_calls set quota_exhausted_at = timestamptz '2026-12-09 10:00+09' where day = '2026-12-09' and api = 't_api';
do $$ begin perform public.mark_api_quota_exhausted('t_api', date '2026-12-09'); end $$;
select is((select quota_exhausted_at from public.api_daily_calls where day = '2026-12-09' and api = 't_api'),
  timestamptz '2026-12-09 10:00+09', '두 번째 소진 표시는 처음 시각을 바꾸지 않음');

select * from finish();
rollback;

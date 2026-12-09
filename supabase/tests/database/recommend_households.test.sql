-- 추천 최소 세대수 거르기 테스트 (BANB-138, QA docs/qa/tc-recommend-households-v1.md HF·HB·HS). 실행: npm run db:test (로컬 Supabase 필요)
-- 표본(모두 서울 강남 11680, 시장 지표 = 가격 방어 + 회전율 → 회전율이 있으면 시장 점수 있음)
--   단지      households  ledger  hh    평형                       가격 방어
--   H299      299         -       299   h299 84㎡, h299b 59㎡      0.99, 0.99
--   H300      300         -       300   h300 84㎡, h300b 59㎡      0.90, 0.90
--   HL        -           450     450   hl 84㎡                    0.80
--   HLS       -           120     120   hls 84㎡                   0.70
--   HK        280         900     280   hk 84㎡                    0.95
--   HN        -           -       -     hn 84㎡                    0.60
--   H0        0           -       0     h0 84㎡                    0.50
--   H99       99          -       99    h99 84㎡                   0.85
--   HB        1000        -       1000  hb 84㎡                    0.75
--   회전율은 모두 0.10(세대수 100 미만·미확인은 BANB-131 규칙으로 빠짐)
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

truncate public.complexes cascade;

create temp table k (name text primary key, id integer);
grant all on k to authenticated;
create temp table res (case_id text primary key, j jsonb);
grant all on res to authenticated;

create function pg_temp.cx(p_name text, p_hh integer, p_ledger integer default null)
returns integer language sql as $$
  with c as (
    insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun, lat, lng, households,
                                  floor_area_ratio_source, building_coverage_ratio_source, ratio_checked_at,
                                  ledger_counts_checked_at, ledger_households, ledger_households_source, ledger_parking_source)
    values ('T-' || p_name, p_name, '11680', '10100', '1', 1, 0, null, null, p_hh,
            case when p_ledger is not null then 'no_value' end, case when p_ledger is not null then 'no_value' end,
            case when p_ledger is not null then now() end,
            case when p_ledger is not null then now() end, p_ledger,
            case when p_ledger is not null then 'recap' end, case when p_ledger is not null then 'no_value' end)
    returning id)
  insert into k select p_name, id from c returning id
$$;
-- 평형 타입 1개 + 시장 지표 + 그 단지 평형 그룹(BANB-144: 추천 후보는 그룹 단위, 타입 1개 그룹 id = 타입 id)
create function pg_temp.at(p_name text, p_cx text, p_area numeric, p_defense numeric, p_price integer default 90000)
returns void language plpgsql as $$
declare v_id integer;
begin
  insert into public.area_types (complex_id, exclusive_area, latest_price, latest_date)
  values ((select id from k where name = p_cx), p_area, p_price, date '2026-11-01')
  returning id into v_id;
  insert into k values (p_name, v_id);
  insert into public.area_market_metrics (area_type_id, current_price, peak_price, defense_ratio, valid_trades_12m, complex_turnover)
  values (v_id, 100000, 100000, p_defense, 5, 0.10);
  perform public.refresh_area_groups(array[(select id from k where name = p_cx)], date '2026-12-04');
end $$;
create function pg_temp.item(p_res jsonb, p_at text) returns jsonb language sql as $$
  select i from jsonb_array_elements(p_res -> 'items') i where (i ->> 'id')::int = (select id from k where name = p_at)
$$;
-- k 에는 단지(대문자)·평형(소문자) 이름이 같이 있고 id 순번이 따로라 겹칠 수 있다 → 평형 이름만 본다
create function pg_temp.names(p_res jsonb) returns text[] language sql as $$
  select coalesce(array_agg(k.name order by k.name), '{}') from jsonb_array_elements(p_res -> 'items') e (i)
  join k on k.id = (i ->> 'id')::int and k.name ~ '^[a-z]'
$$;

select pg_temp.cx('H299', 299); select pg_temp.at('h299', 'H299', 84.0, 0.99); select pg_temp.at('h299b', 'H299', 59.0, 0.99);
select pg_temp.cx('H300', 300); select pg_temp.at('h300', 'H300', 84.0, 0.90); select pg_temp.at('h300b', 'H300', 59.0, 0.90);
select pg_temp.cx('HL', null, 450); select pg_temp.at('hl', 'HL', 84.0, 0.80);
select pg_temp.cx('HLS', null, 120); select pg_temp.at('hls', 'HLS', 84.0, 0.70);
select pg_temp.cx('HK', 280, 900); select pg_temp.at('hk', 'HK', 84.0, 0.95);
select pg_temp.cx('HN', null); select pg_temp.at('hn', 'HN', 84.0, 0.60);
select pg_temp.cx('H0', 0); select pg_temp.at('h0', 'H0', 84.0, 0.50);
select pg_temp.cx('H99', 99); select pg_temp.at('h99', 'H99', 84.0, 0.85);
select pg_temp.cx('HB', 1000); select pg_temp.at('hb', 'HB', 84.0, 0.75);

-- ---------------------------------------------------------------------------
-- 구조·권한 (HF-12·HF-13)
-- ---------------------------------------------------------------------------
select is((select count(*)::int from pg_proc where proname = 'recommend_complexes' and pronamespace = 'public'::regnamespace), 1,
  'HF-12 recommend_complexes 오버로드 1개');
select has_function('public', 'recommend_complexes', array['text[]', 'jsonb', 'text[]', 'text[]', 'jsonb', 'integer[]', 'integer', 'integer', 'integer'],
  'HF-12 9인자(p_min_households + BANB-149 p_price_min·p_price_max) 시그니처');
select hasnt_function('public', 'recommend_complexes', array['text[]', 'jsonb', 'text[]', 'text[]', 'jsonb', 'integer[]'],
  'HF-12 옛 6인자 시그니처 없음');
select ok(not has_function_privilege('anon', 'public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer, integer, integer)', 'execute'),
  'anon 추천 RPC 불가');
select ok(has_function_privilege('authenticated', 'public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer, integer, integer)', 'execute'),
  '로그인 사용자 추천 RPC');
select is((select count(*)::int from public.policy_rules where value::text like '%min_households%' and key <> 'recommend.scoring'), 0,
  'HF-13 policy_rules 에 최소 세대수 기준 없음');
select ok(not ((select value from public.policy_rules where key = 'recommend.scoring') ? 'min_households'),
  'HF-13 recommend.scoring 에 min_households 키 없음');

-- ---------------------------------------------------------------------------
-- HF. 거르기 판정
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into res values ('none', public.recommend_complexes());
insert into res values ('zero', public.recommend_complexes(p_min_households => 0));
insert into res values ('null', public.recommend_complexes(p_min_households => null));
insert into res values ('100', public.recommend_complexes(p_min_households => 100));
insert into res values ('300', public.recommend_complexes(p_min_households => 300));
insert into res values ('500', public.recommend_complexes(p_min_households => 500));
insert into res values ('1000', public.recommend_complexes(p_min_households => 1000));
insert into res values ('2000', public.recommend_complexes(p_min_households => 2000));
insert into res values ('p20_300', public.recommend_complexes(p_buckets => array['p20'], p_min_households => 300));
insert into res values ('p20_300_budget', public.recommend_complexes(p_buckets => array['p20'], p_min_households => 300,
  p_budget => '{"area_over":85,"limits":{"11680":[89999,89999]}}'));
insert into res values ('p20_300_budget_ok', public.recommend_complexes(p_buckets => array['p20'], p_min_households => 300,
  p_budget => '{"area_over":85,"limits":{"11680":[90000,90000]}}'));
reset role;

select is(pg_temp.names(j), array['h0', 'h299', 'h299b', 'h300', 'h300b', 'h99', 'hb', 'hk', 'hl', 'hls', 'hn'],
  'HF-04 인자 없음 = 거르기 없음(11개 평형 모두)') from res where case_id = 'none';
select is((select j from res where case_id = 'zero'), (select j from res where case_id = 'none'), 'HF-04 0 = 거르기 없음(결과 같음)');
select is((select j from res where case_id = 'null'), (select j from res where case_id = 'none'), 'HF-04 null = 거르기 없음(결과 같음)');
select is(pg_temp.names(j), array['h300', 'h300b', 'hb', 'hl'],
  'HF-01·03·05·06·07 300: 299 빠짐·300 남음(경계 포함)·대장 450 남음·대장 120 빠짐·K-apt 280(대장 900) 빠짐·미확인·0 빠짐')
  from res where case_id = '300';
select is((j ->> 'candidates')::int, 4, 'HF-01 300 기준 후보 4개') from res where case_id = '300';
select is(pg_temp.names(j), array['h299', 'h299b', 'h300', 'h300b', 'hb', 'hk', 'hl', 'hls'],
  'HF-02 100: hh ≥ 100 만(99·미확인·0 빠짐)') from res where case_id = '100';
select is(pg_temp.names(j), array['hb'], 'HF-02 500: 1,000세대만') from res where case_id = '500';
select is(pg_temp.names(j), array['hb'], 'HF-02 1000: 경계 포함') from res where case_id = '1000';
select is(pg_temp.names(j), '{}'::text[], 'HF-02 2000: 없음') from res where case_id = '2000';
select is((j ->> 'candidates')::int, 0, 'HF-02 2000: 후보 0') from res where case_id = '2000';
select is(pg_temp.names(j), array['h300b'], 'HF-08·HF-10 평형 20평대 + 300: 단지 단위로 거른 뒤 평형 AND') from res where case_id = 'p20_300';
select is((j ->> 'candidates')::int, 0, 'HF-10 예산까지 AND(가격 90,000 > 한도 89,999)') from res where case_id = 'p20_300_budget';
select is(pg_temp.names(j), array['h300b'], 'HF-10 예산 한도 안이면 남음') from res where case_id = 'p20_300_budget_ok';

-- HF-09 모집단 = 거른 뒤 후보
--   300: 가격 방어 {0.90, 0.90, 0.80, 0.75} → hl 0.80 = 2/4 = 50
--   거르기 없음: 11개 {0.50 0.60 0.70 0.75 0.80 0.85 0.90 0.90 0.95 0.99 0.99} → hl 0.80 = 5/11 = 45.4545
select is((pg_temp.item(j, 'hl') -> 'defense' ->> 'pct')::numeric, 50.0000, 'HF-09 300: 백분위 모집단 = 거른 뒤 4개') from res where case_id = '300';
select is((pg_temp.item(j, 'hl') -> 'defense' ->> 'pct')::numeric, 45.4545, 'HF-09 거르기 없음: 모집단 11개') from res where case_id = 'none';
select is((j ->> 'marketCandidates')::int, 4, 'HF-09 300: `후보 N개 중` N = 거른 뒤 시장 점수 있는 4개') from res where case_id = '300';
select is((j ->> 'marketCandidates')::int, 8, 'HF-09 거르기 없음: 시장 점수 8개(99·미확인·0 은 회전율 빠져 점수 없음)')
  from res where case_id = 'none';
select is((pg_temp.item(j, 'hb') ->> 'topPct')::int, 100, 'HF-09 300: 상위 % 도 거른 뒤 4개 기준(hb 4위 → 100)') from res where case_id = '300';

-- ---------------------------------------------------------------------------
-- HB. BANB-131(100세대 미만 회전율 제외)과의 조합
-- ---------------------------------------------------------------------------
select is(pg_temp.item(j, 'h99') -> 'turnover' ->> 'pct', null, 'HB-01 제한 없음: 99세대는 남고 회전율 빠짐') from res where case_id = 'none';
select is(pg_temp.item(j, 'hn') -> 'turnover' ->> 'pct', null, 'HB-02 제한 없음: 미확인은 남고 회전율 없음(기존과 같음)') from res where case_id = 'none';
select is(pg_temp.item(j, 'h99'), null, 'HB-03 100 이상이면 99세대는 이미 빠짐') from res where case_id = '100';
select ok((pg_temp.item(j, 'hl') -> 'turnover' ->> 'pct') is not null and (pg_temp.item(j, 'h300') -> 'turnover' ->> 'pct') is not null,
  'HB-04 100: 300세대·대장 450 회전율 포함') from res where case_id = '100';

-- HF-11 허용 밖 값은 22023(조용히 바꾸지 않음)
set local role authenticated;
select throws_ok($$select public.recommend_complexes(p_min_households => 250)$$, '22023', null, 'HF-11 250 거부');
select throws_ok($$select public.recommend_complexes(p_min_households => 1)$$, '22023', null, 'HF-11 1 거부');
select throws_ok($$select public.recommend_complexes(p_min_households => -100)$$, '22023', null, 'HF-11 -100 거부');
select throws_ok($$select public.recommend_complexes(p_min_households => 3000)$$, '22023', null, 'HF-11 3000 거부');
reset role;

-- ---------------------------------------------------------------------------
-- HS. 저장 형식(user_preferences.filters 검사 제약)
-- ---------------------------------------------------------------------------
select ok(public.recommend_filters_ok(format('{"buckets":["p30"],"budget":true,"min_households":%s}', v)::jsonb), 'HS-08 허용 ' || v)
  from unnest(array['0', '100', '300', '500', '1000', '2000']) v;
select ok(not public.recommend_filters_ok(format('{"min_households":%s}', v)::jsonb), 'HS-09 거부 ' || v)
  from unnest(array['250', '"300"', '300.5', 'null', '-100', 'true', '[300]']) v;
select ok(public.recommend_filters_ok('{"buckets":["p30"],"budget":true}'), 'HS-10 키 없는 옛 형태 통과');
select ok(not public.recommend_filters_ok('{"foo":1}'), 'HS-11 모르는 키 계속 거부');
select ok(not public.recommend_filters_ok('{"budget":"y"}'), 'HS-11 기존 키 잘못된 값 계속 거부');

insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'rec-hh@example.com');
set local role authenticated;
select lives_ok($$insert into public.user_preferences (filters) values ('{"buckets":["p30"],"budget":true}')$$, 'HS-10 옛 형태 행 저장');
select lives_ok($$update public.user_preferences set filters = '{"buckets":["p30"],"budget":true,"min_households":500}'$$, 'HS-08 500 저장');
select throws_ok($$update public.user_preferences set filters = '{"buckets":["p30"],"budget":true,"min_households":250}'$$,
  '23514', null, 'HS-09 250 저장 거부(검사 제약)');
select throws_ok($$update public.user_preferences set filters = '{"buckets":["p30"],"budget":true,"min_households":"300"}'$$,
  '23514', null, 'HS-09 문자열 저장 거부(검사 제약)');
reset role;

select * from finish();
rollback;

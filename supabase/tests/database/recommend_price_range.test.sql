-- 추천 금액 범위(하한·상한) 테스트 (BANB-149, QA docs/qa/tc-recommend-v1.md RR-01·02·04~10·18~21). 실행: npm run db:test (로컬 Supabase 필요)
-- 표본(모두 서울 강남 11680, 세대수 500, 전용 84㎡, 평형 그룹 = 타입 1개)
--   단지  평형  최근가
--   P1    p1    39,999
--   P2    p2    40,000
--   P3    p3    49,999
--   P4    p4    50,000
--   P5    p5    50,001
--   P6    p6    80,000
--   P7    p7    80,001
--   P8    p8    92,968
--   P9    p9    92,969
--   PN    pn    거래 없음(null)
--   PM    pm_a  39,000 · pm_b 45,000(같은 단지 두 평형, 전용 84 / 110 → 다른 그룹)
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

truncate public.complexes cascade;

create temp table k (name text primary key, id integer);
grant all on k to authenticated;
create temp table res (case_id text primary key, j jsonb);
grant all on res to authenticated;

create function pg_temp.cx(p_name text)
returns void language sql as $$
  with c as (
    insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun, lat, lng, households)
    values ('T-' || p_name, p_name, '11680', '10100', '1', 1, 0, null, null, 500)
    returning id)
  insert into k select p_name, id from c
$$;
create function pg_temp.at(p_name text, p_cx text, p_price integer, p_area numeric default 84.0)
returns void language plpgsql as $$
declare v_id integer;
begin
  insert into public.area_types (complex_id, exclusive_area, latest_price, latest_date)
  values ((select id from k where name = p_cx), p_area, p_price, case when p_price is not null then date '2026-11-01' end)
  returning id into v_id;
  insert into k values (p_name, v_id);
  insert into public.area_market_metrics (area_type_id, current_price, peak_price, defense_ratio, valid_trades_12m, complex_turnover)
  values (v_id, 100000, 100000, 0.9, 5, 0.10);
  perform public.refresh_area_groups(array[(select id from k where name = p_cx)], date '2026-12-04');
end $$;
create function pg_temp.names(p_res jsonb) returns text[] language sql as $$
  select coalesce(array_agg(k.name order by k.name), '{}') from jsonb_array_elements(p_res -> 'items') e (i)
  join k on k.id = (i ->> 'id')::int and k.name ~ '^[a-z]'
$$;

select pg_temp.cx('P1'); select pg_temp.at('p1', 'P1', 39999);
select pg_temp.cx('P2'); select pg_temp.at('p2', 'P2', 40000);
select pg_temp.cx('P3'); select pg_temp.at('p3', 'P3', 49999);
select pg_temp.cx('P4'); select pg_temp.at('p4', 'P4', 50000);
select pg_temp.cx('P5'); select pg_temp.at('p5', 'P5', 50001);
select pg_temp.cx('P6'); select pg_temp.at('p6', 'P6', 80000);
select pg_temp.cx('P7'); select pg_temp.at('p7', 'P7', 80001);
select pg_temp.cx('P8'); select pg_temp.at('p8', 'P8', 92968);
select pg_temp.cx('P9'); select pg_temp.at('p9', 'P9', 92969);
select pg_temp.cx('PN'); select pg_temp.at('pn', 'PN', null);
select pg_temp.cx('PM'); select pg_temp.at('pm_a', 'PM', 39000); select pg_temp.at('pm_b', 'PM', 45000, 110.0);

-- ---------------------------------------------------------------------------
-- 구조·권한
-- ---------------------------------------------------------------------------
select is((select count(*)::int from pg_proc where proname = 'recommend_complexes' and pronamespace = 'public'::regnamespace), 1,
  'recommend_complexes 오버로드 1개');
select has_function('public', 'recommend_complexes', array['text[]', 'jsonb', 'text[]', 'text[]', 'jsonb', 'integer[]', 'integer', 'integer', 'integer'],
  '9인자(p_price_min·p_price_max) 시그니처');
select hasnt_function('public', 'recommend_complexes', array['text[]', 'jsonb', 'text[]', 'text[]', 'jsonb', 'integer[]', 'integer'],
  '옛 7인자 시그니처 없음');
select ok(not has_function_privilege('anon', 'public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer, integer, integer)', 'execute'),
  'anon 추천 RPC 불가');

-- ---------------------------------------------------------------------------
-- RR-J. 판정 경계(RR-10 = RR-01·02 를 SQL 로)
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into res values ('none', public.recommend_complexes(p_min_households => 0));
insert into res values ('r01', public.recommend_complexes(p_min_households => 0, p_price_min => 40000, p_price_max => 80000));
insert into res values ('r02', public.recommend_complexes(p_min_households => 0, p_price_min => 50000, p_price_max => 50000));
insert into res values ('r04', public.recommend_complexes(p_min_households => 0, p_price_min => 40000,
  p_budget => '{"area_over":85,"limits":{"11680":[92968,92968]}}'));
insert into res values ('r05', public.recommend_complexes(p_min_households => 0, p_price_min => 100000,
  p_budget => '{"area_over":85,"limits":{"11680":[92968,92968]}}'));
insert into res values ('r06', public.recommend_complexes(p_min_households => 0, p_price_min => 40000));
insert into res values ('r06max', public.recommend_complexes(p_min_households => 0, p_price_max => 45000));
reset role;

select is(pg_temp.names(j), array['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'pm_a', 'pm_b', 'pn'],
  'RR-07 하한·상한 없음 = 금액 거르기 없음(거래 없는 평형도 남음)') from res where case_id = 'none';
select is(pg_temp.names(j), array['p2', 'p3', 'p4', 'p5', 'p6', 'pm_b'],
  'RR-01 40,000~80,000: 39,999 빠짐 · 40,000 남음(≥) · 80,000 남음(≤) · 80,001 빠짐 · RR-08 평형 단위(pm_b만) · RR-09 거래 없음 빠짐')
  from res where case_id = 'r01';
select is(pg_temp.names(j), array['p4'], 'RR-02 하한 = 상한 50,000: 49,999·50,001 빠짐') from res where case_id = 'r02';
select is(pg_temp.names(j), array['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'pm_b'],
  'RR-04 40,000 · 예산(한도 92,968): 39,999 빠짐 · 40,000 남음 · 92,968 남음 · 92,969 빠짐') from res where case_id = 'r04';
select is((j ->> 'candidates')::int, 0, 'RR-05 한도 < 하한: 0개, 오류 아님') from res where case_id = 'r05';
select is(pg_temp.names(j), array['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'pm_b'],
  'RR-06 하한 40,000 · 상한 없음: 39,999 빠짐 · 40,000 이상 모두 남음(상한 없음) · 거래 없음 빠짐') from res where case_id = 'r06';
select is(pg_temp.names(j), array['p1', 'p2', 'pm_a', 'pm_b'], '상한만 45,000(≤, 경계 포함)') from res where case_id = 'r06max';

-- 눈금 밖·하한 > 상한은 22023
set local role authenticated;
select throws_ok($$select public.recommend_complexes(p_price_min => 42000)$$, '22023', null, '하한 42,000(눈금 아님) 거부');
select throws_ok($$select public.recommend_complexes(p_price_max => 4000)$$, '22023', null, '상한 4,000(0.5억 미만) 거부');
select throws_ok($$select public.recommend_complexes(p_price_max => 310000)$$, '22023', null, '상한 310,000(30억 초과) 거부');
select throws_ok($$select public.recommend_complexes(p_price_min => 80000, p_price_max => 40000)$$, '22023', null, '하한 > 상한 거부');
select lives_ok($$select public.recommend_complexes(p_price_min => 5000, p_price_max => 300000)$$, '끝값 0.5억·30억 허용');
reset role;

-- ---------------------------------------------------------------------------
-- RR-S. 저장 형식(user_preferences.filters 검사 제약, RR-14~RR-21)
-- ---------------------------------------------------------------------------
select ok(public.recommend_filters_ok(v::jsonb), 'RR-14·15·20 허용 ' || v)
  from unnest(array[
    '{"buckets":["p30"],"price_min":40000,"price_max":"budget","min_households":300}',
    '{"price_min":null,"price_max":80000}',
    '{"price_min":null,"price_max":null}',
    '{"price_min":50000,"price_max":50000}',
    '{"price_min":300000,"price_max":"budget"}',
    '{"price_min":5000,"price_max":300000}',
    '{"budget":false,"price_max":80000}'
  ]) v;
select ok(not public.recommend_filters_ok(v::jsonb), 'RR-18·19 거부 ' || v)
  from unnest(array[
    '{"price_min":42000}',
    '{"price_min":4000}',
    '{"price_min":310000}',
    '{"price_min":"4억"}',
    '{"price_min":40000.5}',
    '{"price_min":-5000}',
    '{"price_min":"budget"}',
    '{"price_max":"예산"}',
    '{"price_max":true}',
    '{"price_max":[80000]}',
    '{"price_min":80000,"price_max":40000}'
  ]) v;
select ok(public.recommend_filters_ok(v::jsonb), 'RR-11~13·21 옛 형태 계속 통과 ' || v)
  from unnest(array['{"buckets":["p30"],"budget":true}', '{"budget":false}', '{"buckets":["p30"],"min_households":300}', '{}']) v;
select ok(not public.recommend_filters_ok('{"foo":1}'), '모르는 키 계속 거부');

insert into auth.users (id, email) values ('22222222-2222-2222-2222-222222222222', 'rec-price@example.com');
set local role authenticated;
select lives_ok($$insert into public.user_preferences (filters) values ('{"buckets":["p30"],"budget":true}')$$, 'RR-21 옛 형태 행 저장');
select lives_ok($$update public.user_preferences set filters = '{"buckets":["p30"],"price_min":40000,"price_max":"budget","min_households":300}'$$,
  'RR-16 새 형태 저장');
select throws_ok($$update public.user_preferences set filters = '{"price_min":80000,"price_max":40000}'$$,
  '23514', null, 'RR-19 하한 > 상한 저장 거부(검사 제약)');
select throws_ok($$update public.user_preferences set filters = '{"price_min":42000}'$$,
  '23514', null, 'RR-18 눈금 아닌 값 저장 거부(검사 제약)');
reset role;

select * from finish();
rollback;

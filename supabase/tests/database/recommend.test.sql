-- 추천 R1·R1b 테스트 (BANB-128·BANB-131, QA docs/qa/tc-recommend-v1.md RF·RM·RP·RS·RB). 실행: npm run db:test (로컬 Supabase 필요)
-- 오늘 = 2026-12-04(KST). 시장 지표는 refresh_area_market_metrics(오늘) 로 계산하고, 추천 RPC 묶음은 area_market_metrics 를 직접 넣어
-- 계산 규칙(백분위·가중치·구간·정렬)만 본다.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- 다른 데이터가 있어도(로컬에 운영 표본을 넣은 경우) 이 트랜잭션 안에서만 비운다(끝에 rollback)
truncate public.complexes cascade;

create temp table k (name text primary key, id integer);
grant all on k to authenticated;

create function pg_temp.cx(p_name text, p_sg text, p_hh integer, p_lat double precision default 37.5)
returns integer language sql as $$
  with c as (
    insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun, lat, lng, households)
    values ('T-' || p_name, p_name, p_sg, '10100', '1', 1, 0, p_lat, case when p_lat is null then null else 127.0 end, p_hh)
    returning id)
  insert into k select p_name, id from c returning id
$$;
-- 평형 타입 1개 + 그 단지 평형 그룹 다시 계산(BANB-144: 추천·시장 지표는 그룹 단위). 그룹 id = 그룹 최소 전용 타입 id
create function pg_temp.at(p_name text, p_cx text, p_area numeric, p_price integer default null)
returns integer language plpgsql as $$
declare v_id integer;
begin
  insert into public.area_types (complex_id, exclusive_area, latest_price, latest_date)
  values ((select id from k where name = p_cx), p_area, p_price, case when p_price is null then null else date '2026-11-01' end)
  returning id into v_id;
  insert into k values (p_name, v_id);
  perform public.refresh_area_groups(array[(select id from k where name = p_cx)], date '2026-12-04');
  return v_id;
end $$;
-- 거래 1건: 2024-12-01 이후는 trades_recent, 그 앞은 trades_archive(배열)
create function pg_temp.tr(p_at text, p_d date, p_p integer, p_direct boolean default false, p_cancelled boolean default false)
returns void language plpgsql as $$
declare v_id integer := (select id from k where name = p_at);
begin
  if p_d >= date '2024-12-01' then
    insert into public.trades_recent (area_type_id, contract_date, price, is_direct, cancelled_on, floor)
    values (v_id, p_d, p_p, p_direct, case when p_cancelled then p_d + 1 end, (random() * 100)::smallint);
  else
    insert into public.trades_archive (area_type_id, year, trades)
    values (v_id, extract(year from p_d)::smallint, array[public.pack_archived_trade(p_d, p_p, null, p_direct, p_cancelled)])
    on conflict (area_type_id, year) do update set trades = public.trades_archive.trades || excluded.trades;
  end if;
end $$;
create function pg_temp.m(p_at text) returns public.area_market_metrics language sql as $$
  select * from public.area_market_metrics where area_type_id = (select id from k where name = p_at)
$$;

-- ---------------------------------------------------------------------------
-- 구조·권한 (RS-08·RS-10)
-- ---------------------------------------------------------------------------
select has_table('public', 'area_market_metrics', 'area_market_metrics 테이블');
select columns_are('public', 'area_market_metrics', array['area_type_id', 'current_price', 'peak_price', 'defense_ratio',
  'valid_trades_12m', 'complex_turnover', 'computed_at'], '명세 컬럼(현재가·전고점·가격 방어·12개월 유효 거래·단지 회전율·computed_at)');
select has_table('public', 'user_preferences', 'user_preferences 테이블');
select columns_are('public', 'user_preferences', array['user_id', 'filters', 'commuters', 'preferences', 'excluded_complex_ids',
  'version', 'updated_at'], '명세 컬럼');
select ok(has_table_privilege('anon', 'public.area_market_metrics', 'select'), 'RS-08 시장 지표 anon 읽기(complexes 와 같음)');
select ok(not has_table_privilege('authenticated', 'public.area_market_metrics', 'insert'), 'RS-08 로그인 사용자 쓰기 불가');
select ok(not has_table_privilege('authenticated', 'public.area_market_metrics', 'update'), 'RS-08 로그인 사용자 update 불가');
select ok(not has_function_privilege('authenticated', 'public.refresh_area_market_metrics(date)', 'execute'), '갱신 함수 로그인 사용자 불가');
select ok(not has_table_privilege('anon', 'public.user_preferences', 'select'), 'RS-03 anon 설정 select 권한 없음');
select ok(not has_table_privilege('anon', 'public.user_preferences', 'insert'), 'RS-03 anon 설정 insert 권한 없음');
select ok(not has_function_privilege('anon', 'public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer, integer, integer)', 'execute'),
  'RS-03 anon 추천 RPC 불가');
select ok(has_function_privilege('authenticated', 'public.recommend_complexes(text[], jsonb, text[], text[], jsonb, integer[], integer, integer, integer)', 'execute'),
  '로그인 사용자 추천 RPC');
select is((select count(*)::int from public.policy_rules where key = 'recommend.scoring'), 1, 'RM-X8 recommend.scoring 1행');
select is((select checked_on from public.policy_rules where key = 'recommend.scoring'), null, '규제 기준일(checked_on 최댓값)에 영향 없음');
select is((select (value ->> 'turnover_min_households')::int from public.policy_rules where key = 'recommend.scoring'), 100,
  'RB-08 turnover_min_households 기본값 100(R1b 마이그레이션)');

-- ---------------------------------------------------------------------------
-- RM. 시장 지표 계산 (refresh_area_market_metrics, 오늘 2026-12-04)
-- ---------------------------------------------------------------------------
select pg_temp.cx('M', '11680', 1000);
-- RM-T1 직거래 제외 / RM-T2 해제 제외
select pg_temp.at('t1', 'M', 40.0); select pg_temp.tr('t1', '2026-10-01', 100000); select pg_temp.tr('t1', '2026-11-01', 102000);
select pg_temp.tr('t1', '2026-11-02', 60000, true);
select pg_temp.at('t2', 'M', 41.0); select pg_temp.tr('t2', '2026-10-01', 100000); select pg_temp.tr('t2', '2026-11-01', 102000);
select pg_temp.tr('t2', '2026-11-02', 130000, false, true);
-- RM-T3 직거래 1건뿐
select pg_temp.at('t3', 'M', 42.0); select pg_temp.tr('t3', '2026-11-01', 90000, true);
-- RM-M2 홀수 / RM-M3 짝수 평균 내림 / RM-M4 6개월 경계(2026-06-04 제외)
select pg_temp.at('m2', 'M', 43.0); select pg_temp.tr('m2', '2026-07-01', 90000); select pg_temp.tr('m2', '2026-08-01', 100000);
select pg_temp.tr('m2', '2026-09-01', 98000);
select pg_temp.at('m3', 'M', 44.0); select pg_temp.tr('m3', '2026-07-01', 100001); select pg_temp.tr('m3', '2026-08-01', 100002);
select pg_temp.at('m4', 'M', 45.0); select pg_temp.tr('m4', '2026-06-04', 90000); select pg_temp.tr('m4', '2026-06-05', 100000);
select pg_temp.tr('m4', '2026-07-01', 110000);
-- RM-O1~O4 이상치 경계 + RM-H6 7년 안 고가 이상치는 전고점에서 제외
select pg_temp.at('o', 'M', 46.0);
select pg_temp.tr('o', '2026-01-10', 100000); select pg_temp.tr('o', '2026-02-10', 100000); select pg_temp.tr('o', '2026-03-10', 110000);
select pg_temp.tr('o', '2026-09-01', 80000); select pg_temp.tr('o', '2026-09-01', 79999); select pg_temp.tr('o', '2026-09-01', 120000);
select pg_temp.tr('o', '2026-09-01', 120001);
-- RM-O5 비교 대상 2건 / RM-O6 유효 2건(직거래 1건)
select pg_temp.at('o5', 'M', 47.0); select pg_temp.tr('o5', '2026-01-10', 100000); select pg_temp.tr('o5', '2026-02-10', 100000);
select pg_temp.tr('o5', '2026-09-01', 50000);
select pg_temp.at('o6', 'M', 48.0); select pg_temp.tr('o6', '2026-01-10', 100000); select pg_temp.tr('o6', '2026-02-10', 100000);
select pg_temp.tr('o6', '2026-02-11', 100000, true); select pg_temp.tr('o6', '2026-09-01', 50000);
-- RM-O7 이상치 뺀 뒤 현재가
select pg_temp.at('o7', 'M', 49.0);
select pg_temp.tr('o7', '2026-01-10', 100000); select pg_temp.tr('o7', '2026-02-10', 100000); select pg_temp.tr('o7', '2026-03-10', 110000);
select pg_temp.tr('o7', '2026-07-01', 79999); select pg_temp.tr('o7', '2026-08-01', 100000); select pg_temp.tr('o7', '2026-09-01', 101000);
-- RM-H1 7년 안 같은 날 직거래 고가 제외
select pg_temp.at('h1', 'M', 50.0); select pg_temp.tr('h1', '2021-05-01', 120000); select pg_temp.tr('h1', '2021-05-01', 130000, true);
-- RM-H2 2013 이전 반기 제외(반기 13 = 2012 하반기)
select pg_temp.at('h2', 'M', 51.0); select pg_temp.tr('h2', '2021-05-01', 110000);
insert into public.area_type_halves values ((select id from k where name = 'h2'),
  public.pack_half_stats(13::smallint, 5, 150000, date '2012-08-01', 90000, 100000));
-- RM-H3 반기 최고가 = 중앙값 130% 정확히 → 그대로 / RM-H4 넘으면 중앙값
select pg_temp.at('h3', 'M', 52.0);
insert into public.area_type_halves values ((select id from k where name = 'h3'),
  public.pack_half_stats(20::smallint, 5, 65000, date '2016-03-01', 40000, 50000));
select pg_temp.at('h4', 'M', 53.0);
insert into public.area_type_halves values ((select id from k where name = 'h4'),
  public.pack_half_stats(20::smallint, 5, 65001, date '2016-03-01', 40000, 50000));
-- RM-H5 원본 반기(28 = 2020 상반기, raw_half_from)의 반기 요약 값은 쓰지 않는다(원본으로 다시 계산)
select pg_temp.at('h5', 'M', 54.0); select pg_temp.tr('h5', '2020-03-01', 100000);
insert into public.area_type_halves values ((select id from k where name = 'h5'),
  public.pack_half_stats(20::smallint, 1, 90000, date '2016-03-01', 90000, 90000)
  || public.pack_half_stats(28::smallint, 1, 999999, date '2020-03-01', 999999, 999999));
-- RM-F 거래 적음
select pg_temp.at('f1', 'M', 55.0); select pg_temp.tr('f1', '2026-10-01', 100000);
select pg_temp.at('f2', 'M', 56.0); select pg_temp.tr('f2', '2026-10-01', 100000); select pg_temp.tr('f2', '2026-11-01', 100000);
select pg_temp.at('f3', 'M', 57.0);
select pg_temp.tr('f3', '2025-06-01', 100000); select pg_temp.tr('f3', '2025-07-01', 100000); select pg_temp.tr('f3', '2025-08-01', 100000);
select pg_temp.tr('f3', '2026-01-10', 100000); select pg_temp.tr('f3', '2026-02-10', 100000); select pg_temp.tr('f3', '2026-03-10', 200000);
select pg_temp.at('f4', 'M', 58.0); select pg_temp.tr('f4', '2026-09-01', 100000); select pg_temp.tr('f4', '2026-10-01', 100000, true);
select pg_temp.tr('f4', '2026-11-01', 100000, true);
-- RM-R1 단지 회전율(1,000세대, 평형 합 50건) / RM-R2 세대수 없음·0
select pg_temp.cx('R', '11680', 1000);
select pg_temp.at('r1', 'R', 84.0); select pg_temp.at('r2', 'R', 59.0);
select pg_temp.tr('r1', ('2026-01-01'::date + g), 100000) from generate_series(0, 29) g;
select pg_temp.tr('r2', ('2026-01-01'::date + g), 80000) from generate_series(0, 19) g;
select pg_temp.cx('R0', '11680', null); select pg_temp.at('r0', 'R0', 84.0); select pg_temp.tr('r0', '2026-10-01', 100000);
select pg_temp.cx('RZ', '11680', 0); select pg_temp.at('rz', 'RZ', 84.0); select pg_temp.tr('rz', '2026-10-01', 100000);

-- 반기 요약을 위에서 따로 넣었으므로 그룹(반기 요약 포함)을 다시 계산한다
select public.rebuild_area_groups(0, 100000, date '2026-12-04');
select lives_ok($$select public.refresh_area_market_metrics(date '2026-12-04')$$, '갱신 함수 실행');

select is((pg_temp.m('t1')).current_price, 101000, 'RM-T1 직거래 제외 현재가 101,000');
select is((pg_temp.m('t2')).current_price, 101000, 'RM-T2 해제 제외 현재가 101,000');
select is((pg_temp.m('t3')).current_price, null, 'RM-T3 직거래뿐 → 현재가 없음');
select is((pg_temp.m('t3')).valid_trades_12m, 0::smallint, 'RM-T3 유효 0건');
select is((pg_temp.m('m2')).current_price, 98000, 'RM-M2 홀수 중앙값 98,000');
select is((pg_temp.m('m3')).current_price, 100001, 'RM-M3 짝수 → 평균 만원 미만 내림 100,001');
select is((pg_temp.m('m4')).current_price, 105000, 'RM-M4 계약일 = 오늘 − 6개월(2026-06-04)은 제외');
select is((pg_temp.m('m4')).valid_trades_12m, 3::smallint, 'RM-M4 12개월에는 포함');
select is((pg_temp.m('o')).valid_trades_12m, 5::smallint, 'RM-O1~O4 80,000·120,000(정확히 ±20%) 남김, 79,999·120,001 제외');
select is((pg_temp.m('o')).current_price, 100000, 'RM-O 6개월 유효 80,000·120,000 중앙값');
select is((pg_temp.m('o')).peak_price, 120000, 'RM-H6 7년 안 고가 이상치(120,001)는 전고점에서 빼고 다음 최고가');
select is((pg_temp.m('o5')).current_price, 50000, 'RM-O5 비교 대상 2건 → 판정 안 함 → 남김');
select is((pg_temp.m('o6')).current_price, 50000, 'RM-O6 직거래 빼면 2건 → 판정 안 함 → 남김');
select is((pg_temp.m('o7')).current_price, 100500, 'RM-O7 79,999 빠진 뒤 현재가 100,500');
select is((pg_temp.m('h1')).peak_price, 120000, 'RM-H1 같은 날 직거래 고가 제외');
select is((pg_temp.m('h2')).peak_price, 110000, 'RM-H2 2013 이전 반기 제외');
select is((pg_temp.m('h3')).peak_price, 65000, 'RM-H3 반기 최고가가 중앙값 130% 정확히 → 그대로');
select is((pg_temp.m('h4')).peak_price, 50000, 'RM-H4 130% 넘으면 그 반기 중앙값');
select is((pg_temp.m('h5')).peak_price, 100000, 'RM-H5 원본 반기 요약 값은 안 씀(경계 = raw_half_from)');
select is((select count(*)::int from public.area_market_metrics where defense_ratio > 1), 0, 'RM-H7 가격 방어 ≤ 1');
select is((pg_temp.m('t1')).defense_ratio, 0.9902, '가격 방어 = 101,000 ÷ 102,000');
select is((pg_temp.m('f1')).defense_ratio, null, 'RM-F1 12개월 1건 → 거래 적음(가격 방어 빠짐)');
select isnt((pg_temp.m('f2')).defense_ratio, null, 'RM-F2 2건 → 계산');
select is((pg_temp.m('f3')).valid_trades_12m, 2::smallint, 'RM-F3 3건 중 이상치 1건 → 유효 2건');
select isnt((pg_temp.m('f3')).defense_ratio, null, 'RM-F3 유효 2건 → 계산');
select is((pg_temp.m('f4')).defense_ratio, null, 'RM-F4 직거래 2건 → 유효 1건 → 거래 적음');
select is((pg_temp.m('r1')).complex_turnover, 0.05, 'RM-R1 회전율 50 ÷ 1,000');
select is((pg_temp.m('r2')).complex_turnover, 0.05, 'RM-R1 같은 단지 평형은 같은 회전율');
select is((pg_temp.m('r0')).complex_turnover, null, 'RM-R2 세대수 없음 → 회전율 빠짐');
select is((pg_temp.m('rz')).complex_turnover, null, 'RM-R2 세대수 0 → 회전율 빠짐(0으로 나누기 없음)');
select is((select count(*)::int from public.area_market_metrics), (select count(*)::int from public.area_groups), '평형 그룹마다 1행(BANB-144)');
select is((select count(*)::int from public.area_market_metrics where computed_at <> now()), 0, 'RM-X7 computed_at = 이번 계산');

-- RM-X8 설정값을 바꾸면 결과가 바뀐다(이상치 20% → 30%: 79,999·120,001 도 남음)
update public.policy_rules set value = jsonb_set(value, '{market,outlier,pct}', '30') where key = 'recommend.scoring';
select public.refresh_area_market_metrics(date '2026-12-04');
select is((pg_temp.m('o')).valid_trades_12m, 7::smallint, 'RM-X8 이상치 기준을 설정에서 읽음(30% → 7건)');
update public.policy_rules set value = jsonb_set(value, '{market,outlier,pct}', '20') where key = 'recommend.scoring';

-- ---------------------------------------------------------------------------
-- 추천 RPC (지표는 직접 넣는다)
-- ---------------------------------------------------------------------------
truncate public.complexes cascade;
delete from k;

-- 로그인 필요(RS-03)
select throws_ok($$select public.recommend_complexes()$$, '42501', null, 'RS-03 auth.uid() 없으면 거부');

create function pg_temp.loc(p_cx text, p_station integer, p_elem integer, p_mart integer, p_park integer,
                            p_acad integer, p_hosp integer, p_groups text[] default array['station','school','park','store','mart'])
returns void language sql as $$
  insert into public.complex_location_metrics (complex_id, station_name, station_lines, station_distance_m, stations_1km,
    elementary_name, elementary_distance_m, park_name, park_distance_m, academies_1km, hospitals_1km, mart_name, mart_distance_m, source_dates)
  select (select id from k where name = p_cx),
    case when 'station' = any (p_groups) and p_station is not null then '역' end,
    case when 'station' = any (p_groups) and p_station is not null then array['1호선'] end,
    case when 'station' = any (p_groups) then p_station end,
    case when 'station' = any (p_groups) then 1 end,
    case when 'school' = any (p_groups) and p_elem is not null then '초' end,
    case when 'school' = any (p_groups) then p_elem end,
    case when 'park' = any (p_groups) and p_park is not null then '공원' end,
    case when 'park' = any (p_groups) then p_park end,
    case when 'store' = any (p_groups) then p_acad end,
    case when 'store' = any (p_groups) then p_hosp end,
    case when 'mart' = any (p_groups) and p_mart is not null then '마트' end,
    case when 'mart' = any (p_groups) then p_mart end,
    (select jsonb_object_agg(g, '2026-12-01') from unnest(p_groups) g)
$$;
create function pg_temp.mm(p_at text, p_defense numeric, p_turnover numeric) returns void language sql as $$
  insert into public.area_market_metrics (area_type_id, current_price, peak_price, defense_ratio, valid_trades_12m, complex_turnover)
  values ((select id from k where name = p_at), 100000, 100000, p_defense, 5, p_turnover)
$$;
-- 결과 항목 1개(평형 이름으로)
create function pg_temp.item(p_res jsonb, p_at text) returns jsonb language sql as $$
  select i from jsonb_array_elements(p_res -> 'items') i where (i ->> 'id')::int = (select id from k where name = p_at)
$$;
-- k 에는 단지(대문자 시작)·평형(소문자) 이름이 같이 있고 id 순번이 따로라 겹칠 수 있다 → 평형 이름만 본다
create function pg_temp.names(p_res jsonb) returns text[] language sql as $$
  select array_agg(k.name order by o) from jsonb_array_elements(p_res -> 'items') with ordinality e (i, o)
  join k on k.id = (i ->> 'id')::int and k.name ~ '^[a-z]'
$$;
create temp table res (case_id text primary key, j jsonb);
grant all on res to authenticated;

-- RM-X 손계산 표(후보 4개, 같은 30평대 → 회전율 구간 후보 3개 < 10 → 전체 기준)
--   A 0.95·0.10·(250m·30곳·800m·450m) / B 0.90·0.05·(300m·10곳·1,000m·1,000m) / C 0.90·0.20·(301m·10곳·2,001m·없음) / D 0.80·세대수 없음·좌표 없음
select pg_temp.cx('A', '11680', 1000); select pg_temp.at('a', 'A', 84.0, 100000); select pg_temp.mm('a', 0.95, 0.10);
select pg_temp.loc('A', 300, 250, 800, 450, 10, 30);
select pg_temp.cx('B', '11680', 1000); select pg_temp.at('b', 'B', 84.0, 100000); select pg_temp.mm('b', 0.90, 0.05);
select pg_temp.loc('B', 300, 300, 1000, 1000, 10, 10);
select pg_temp.cx('C', '11650', 1000); select pg_temp.at('c', 'C', 84.0, 100000); select pg_temp.mm('c', 0.90, 0.20);
select pg_temp.loc('C', 300, 301, 2001, null, 10, 10);
select pg_temp.cx('D', '11350', null, null); select pg_temp.at('d', 'D', 84.0, 100000); select pg_temp.mm('d', 0.80, null);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into res values ('x', public.recommend_complexes());
reset role;
select is((res.j ->> 'candidates')::int, 4, 'RM-X 후보 4개') from res where case_id = 'x';
select is((pg_temp.item(j, 'a') ->> 'market')::numeric, 88.8889, 'RM-X1 A 시장 지표 88.89') from res where case_id = 'x';
select is((pg_temp.item(j, 'b') ->> 'market')::numeric, 58.3333, 'RM-X1 B 58.33') from res where case_id = 'x';
select is((pg_temp.item(j, 'c') ->> 'market')::numeric, 69.4444, 'RM-X1 C 69.44') from res where case_id = 'x';
select is(pg_temp.item(j, 'd') ->> 'market', null, 'RB-01 D 가격 방어만(1개) → 시장 점수 없음') from res where case_id = 'x';
select is((res.j ->> 'marketCandidates')::int, 3, 'RB-03 시장 점수 있는 후보 3개(D 제외)') from res where case_id = 'x';
select is(pg_temp.names(j), array['a', 'c', 'b', 'd'], 'RM-X1·RP-W6 선호 없음 → 시장 지표 순 A > C > B > D') from res where case_id = 'x';
select is(array[(pg_temp.item(j, 'a') ->> 'topPct')::int, (pg_temp.item(j, 'c') ->> 'topPct')::int,
                (pg_temp.item(j, 'b') ->> 'topPct')::int, (pg_temp.item(j, 'd') ->> 'topPct')::int],
          array[34, 67, 100, null], 'RM-X2·RB-03 상위 % = ceil(순위 ÷ 3 × 100), N = 시장 점수 있는 후보') from res where case_id = 'x';
-- 항목 백분위 모집단은 그대로(시장 점수 없는 D 의 가격 방어 0.80 도 셈, RB-04)
select is((pg_temp.item(j, 'b') -> 'defense' ->> 'pct')::numeric, 75.0000, 'RM-X5·RB-04 동점(0.90) 같은 백분위 75(모집단 4개)') from res where case_id = 'x';
select is((pg_temp.item(j, 'c') -> 'defense' ->> 'pct')::numeric, 75.0000, 'RM-X5 동점 C 도 75') from res where case_id = 'x';
select is((pg_temp.item(j, 'a') -> 'turnover' ->> 'pct')::numeric, 66.6667, 'RM-R5 회전율 0.10 → 66.67') from res where case_id = 'x';
select is((pg_temp.item(j, 'c') -> 'turnover' ->> 'pct')::numeric, 100.0000, 'RM-R5 0.20 → 100') from res where case_id = 'x';
select is((pg_temp.item(j, 'b') -> 'facility' ->> 'mart')::numeric, 100::numeric, 'RM-S2 마트 1,000m → 100') from res where case_id = 'x';
select is((pg_temp.item(j, 'c') -> 'facility' ->> 'mart')::numeric, 0::numeric, 'RM-S2 마트 2,001m → 0') from res where case_id = 'x';
select is((pg_temp.item(j, 'c') -> 'facility' ->> 'park')::numeric, 0::numeric, 'RM-S3 공원 3km 안에 없음 → 0') from res where case_id = 'x';
select is((pg_temp.item(j, 'b') -> 'facility' ->> 'park')::numeric, 50::numeric, 'RM-S3 공원 1,000m → 50') from res where case_id = 'x';
select is((pg_temp.item(j, 'c') -> 'facility' ->> 'elementary')::numeric, 60::numeric, 'RM-S1 초등 301m → 60') from res where case_id = 'x';
select is((pg_temp.item(j, 'b') -> 'facility' ->> 'elementary')::numeric, 100::numeric, 'RM-S1 초등 300m → 100') from res where case_id = 'x';
-- 병원 백분위 모집단 = 값 있는 후보 3개(D 좌표 없음 제외): 30 → 100, 10 → 66.67
select is((pg_temp.item(j, 'b') -> 'facility' ->> 'hospital')::numeric, 66.6667, 'RM-S6 좌표 없는 후보는 병원 모집단에서 빠짐') from res where case_id = 'x';
select is(pg_temp.item(j, 'd') -> 'facility' ->> 'pct', null, 'RM-S6 좌표 없음 → 주변 시설 빠짐') from res where case_id = 'x';
select is((pg_temp.item(j, 'a') -> 'facility' ->> 'pct')::numeric, 100.0000, 'RM-X4 시설 평균 → 다시 백분위') from res where case_id = 'x';

-- RU-15 뺀 단지는 계산 뒤에 뺀다(다른 후보의 상위 % 그대로)
set local role authenticated;
insert into res values ('x_ex', public.recommend_complexes(p_excluded => array[(select id from k where name = 'A')]));
reset role;
select is(pg_temp.names(j), array['c', 'b', 'd'], 'RU-12 뺀 단지 평형이 목록에서 빠짐') from res where case_id = 'x_ex';
select is((pg_temp.item(j, 'c') ->> 'topPct')::int, 67, 'RU-15 다른 후보 상위 % 안 바뀜') from res where case_id = 'x_ex';
select is((j ->> 'candidates')::int, 4, 'RU-15 후보 수 그대로') from res where case_id = 'x_ex';

-- RP-C 출퇴근 지역 기준: A 강남(11680), C 서초(11650), D 노원(11350)
set local role authenticated;
insert into res values ('c1', public.recommend_complexes(p_prefs => array['commute'],
  p_commuters => '[{"same":"11680","adjacent":["11650","11710"]}]'));
insert into res values ('c2', public.recommend_complexes(p_prefs => array['commute'],
  p_commuters => '[{"same":"11680","adjacent":["11650","11710"]},{"same":"11350","adjacent":["11305"]}]'));
insert into res values ('c3', public.recommend_complexes(p_prefs => array['commute'],
  p_commuters => '[{"same":"11680","adjacent":["11650","11710"]},{"same":"11710","adjacent":["11680"]}]'));
reset role;
select is((pg_temp.item(j, 'a') -> 'commute' ->> 'score')::numeric, 100::numeric, 'RP-C1 같은 구 100') from res where case_id = 'c1';
select is((pg_temp.item(j, 'c') -> 'commute' ->> 'score')::numeric, 60::numeric, 'RP-C2 인접 구 60') from res where case_id = 'c1';
select is((pg_temp.item(j, 'd') -> 'commute' ->> 'score')::numeric, 0::numeric, 'RP-C3 그 밖 0') from res where case_id = 'c1';
select is((pg_temp.item(j, 'c') -> 'commute' ->> 'score')::numeric, 0::numeric, 'RP-C7 두 사람(강남·노원), 서초 → min(60, 0) = 0') from res where case_id = 'c2';
select is(pg_temp.item(j, 'c') -> 'commute' -> 'each', '[60, 0]'::jsonb, '사람별 점수') from res where case_id = 'c2';
select is((pg_temp.item(j, 'a') -> 'commute' ->> 'score')::numeric, 60::numeric, 'RP-C8 나 강남·배우자 송파, 강남 → min(100, 60) = 60') from res where case_id = 'c3';
select is(pg_temp.names(j), array['a', 'b', 'c', 'd'], 'RP-W4 하나만 고름 → 그 점수 구간(100: A·B, 60: C, 0: D) 안에서 시장 지표 순')
  from res where case_id = 'c1';

truncate public.complexes cascade;
delete from k;

-- RP-S 역세권(도보 = max(1, ceil(거리 × 1.3 ÷ 67)))
select pg_temp.cx('S' || d, '11680', 100), pg_temp.at('s' || d, 'S' || d, 84.0, 100000), pg_temp.loc('S' || d, d, 100, 100, 100, 1, 1)
from unnest(array[257, 258, 515, 516, 773, 774, 0]) d;
select pg_temp.cx('Snone', '11680', 100); select pg_temp.at('snone', 'Snone', 84.0, 100000); select pg_temp.loc('Snone', null, 100, 100, 100, 1, 1);
select pg_temp.cx('Sdone', '11680', 100); select pg_temp.at('sdone', 'Sdone', 84.0, 100000);
select pg_temp.loc('Sdone', null, 100, 100, 100, 1, 1, array['school', 'park']);
select pg_temp.cx('Snocoord', '11680', 100, null); select pg_temp.at('snocoord', 'Snocoord', 84.0, 100000);
set local role authenticated;
insert into res values ('s', public.recommend_complexes(p_prefs => array['station']));
reset role;
select is(array(select (pg_temp.item(j, n) -> 'station' ->> 'score')::int
                from unnest(array['s257', 's258', 's515', 's516', 's773', 's774', 's0', 'snone']) n),
          array[100, 70, 70, 40, 40, 0, 100, 0], 'RP-S1~S3 도보 5·6·10·11·15·16·1분·3km 안에 없음') from res where case_id = 's';
select is((pg_temp.item(j, 's0') -> 'station' ->> 'walk')::int, 1, 'RP-S3 0m → 도보 1분') from res where case_id = 's';
select is(pg_temp.item(j, 'sdone') -> 'station' ->> 'score', null, 'RP-S7 역 계산 전 → 값 없음') from res where case_id = 's';
select is((pg_temp.item(j, 'sdone') ->> 'pref')::numeric, 0::numeric, 'RP-S7 값 없는 선호 항목 0점') from res where case_id = 's';
select is((pg_temp.item(j, 'snocoord') ->> 'pref')::numeric, 0::numeric, 'RP-S7 좌표 없음 0점') from res where case_id = 's';

-- RP-W 가중 평균·10점 구간
truncate public.complexes cascade;
delete from k;
-- X: 역 도보 6~10분(70) + 학군 = (초등 400m 60 + 학원 백분위 80) ÷ 2 = 70 → (4×70 + 3×70) ÷ 7 = 70 → 70점 구간(RP-W2)
select pg_temp.cx('X', '11680', 100); select pg_temp.at('x', 'X', 84.0, 100000); select pg_temp.loc('X', 500, 400, 100, 100, 40, 1);
select pg_temp.mm('x', 0.50, null);
-- 학원 수 모집단(5개): 10·20·30·40(X)·50 → X 4/5 = 80
select pg_temp.cx('Y' || n, '11650', 100), pg_temp.at('y' || n, 'Y' || n, 84.0, 100000), pg_temp.loc('Y' || n, 100, 100, 100, 100, n * 10, 1),
       pg_temp.mm('y' || n, n / 10.0, null)
from unnest(array[1, 2, 3, 5]) n;
set local role authenticated;
insert into res values ('w2', public.recommend_complexes(p_prefs => array['station', 'school']));
insert into res values ('w1', public.recommend_complexes(p_prefs => array['station', 'region', 'commute'], p_regions => array['11680'],
  p_commuters => '[{"same":"11650","adjacent":["11680"]}]'));
reset role;
select is((pg_temp.item(j, 'x') -> 'school' ->> 'score')::numeric, 70::numeric, 'RP-S4 학군 = (60 + 80) ÷ 2') from res where case_id = 'w2';
select is((pg_temp.item(j, 'x') ->> 'pref')::numeric, 70::numeric, 'RP-W2 (4×70 + 3×70) ÷ 7 = 70') from res where case_id = 'w2';
select is((pg_temp.item(j, 'x') ->> 'band')::int, 7, 'RP-W2 70점 구간(부동소수로 60점 구간에 떨어지지 않음)') from res where case_id = 'w2';
-- (4×70 + 3×100 + 2×60) ÷ 9 = 77.78
select is((pg_temp.item(j, 'x') ->> 'pref')::numeric, 77.7778, 'RP-W1 가중치 1위 4·2위 3·3위 2') from res where case_id = 'w1';
-- RP-W5 정렬: 1차 10점 구간, 2차 시장 지표. Y 들은 역 100(4)·지역 0(3)·출퇴근 100(2) = 66.67 → 60점 구간, X 77.78 → 70점 구간
select is((pg_temp.names(j))[1], 'x', 'RP-W5 구간이 높으면 시장 지표가 낮아도 앞') from res where case_id = 'w1';
select is((pg_temp.names(j))[2:5], array['y5', 'y3', 'y2', 'y1'], 'RP-W5 같은 구간 안에서는 시장 지표 높은 순') from res where case_id = 'w1';

-- RP-W3 100점 단독 구간 / RP-W7 동점이면 평형 id 오름차순
truncate public.complexes cascade;
delete from k;
select pg_temp.cx('P1', '11680', 100); select pg_temp.at('p1', 'P1', 84.0, 100000); select pg_temp.loc('P1', 100, 100, 100, 100, 1, 1);
select pg_temp.cx('P2', '11680', 100); select pg_temp.at('p2', 'P2', 84.0, 100000); select pg_temp.loc('P2', 600, 100, 100, 100, 1, 1);
select pg_temp.cx('P3', '11680', 100); select pg_temp.at('p3', 'P3', 84.0, 100000); select pg_temp.loc('P3', 600, 100, 100, 100, 1, 1);
set local role authenticated;
insert into res values ('w3', public.recommend_complexes(p_prefs => array['station']));
reset role;
select is((pg_temp.item(j, 'p1') ->> 'band')::int, 10, 'RP-W3 100점 → 단독 구간 10') from res where case_id = 'w3';
select is(pg_temp.names(j), array['p1', 'p2', 'p3'], 'RP-W7 같은 구간·같은 시장 지표 → 평형 id 오름차순') from res where case_id = 'w3';

-- RF 거르기
truncate public.complexes cascade;
delete from k;
-- 구간 경계 타입(49.99·50.00 등)은 같은 단지면 한 평형 그룹이 되므로 단지를 나눈다(BANB-144)
select pg_temp.cx('F1', '11680', 100); select pg_temp.cx('F2', '11680', 100); select pg_temp.cx('F3', '11680', 100);
select pg_temp.cx('F4', '11680', 100); select pg_temp.cx('F5', '11680', 100); select pg_temp.cx('F6', '11680', 100);
select pg_temp.at('f4999', 'F1', 49.99, 100000); select pg_temp.at('f5000', 'F2', 50.00, 100000);
select pg_temp.at('f7499', 'F3', 74.99, 100000); select pg_temp.at('f7500', 'F4', 75.00, 100000);
select pg_temp.at('fbig', 'F5', 101.0, 150000); select pg_temp.at('fnone', 'F6', 120.0, null);
set local role authenticated;
insert into res values ('b1', public.recommend_complexes(p_buckets => array['p20']));
insert into res values ('b2', public.recommend_complexes(p_budget => '{"area_over":85,"limits":{"11680":[100000,150000]}}'));
insert into res values ('b3', public.recommend_complexes(p_budget => '{"area_over":85,"limits":{"11680":[99999,149999]}}'));
insert into res values ('b4', public.recommend_complexes(p_budget => '{"area_over":85,"limits":{"11650":[999999,999999]}}'));
insert into res values ('b5', public.recommend_complexes());
reset role;
select is(pg_temp.names(j), array['f5000', 'f7499'], 'RF-01 20평대 = 전용 50 이상 75 미만') from res where case_id = 'b1';
select is((j ->> 'candidates')::int, 5, 'RF-03 필요 자금 = 가용 현금(최대 매수가 = 가격) → 남음, RF-12 거래 없는 평형은 예산 켜면 빠짐')
  from res where case_id = 'b2';
select is((j ->> 'candidates')::int, 0, 'RF-04 최대 매수가 − 1 → 빠짐(85㎡ 초과는 두 번째 값)') from res where case_id = 'b3';
select is((j ->> 'candidates')::int, 0, '예산 표에 없는 시군구는 뺌') from res where case_id = 'b4';
select is((j ->> 'candidates')::int, 6, 'RF-12 예산 끄면 거래 없는 평형도 포함') from res where case_id = 'b5';
select is(j -> 'items', '[]'::jsonb, 'RF-13 후보 0개 → 빈 목록(오류 아님)') from res where case_id = 'b3';

-- ---------------------------------------------------------------------------
-- RB. 시장 지표 정보 부족(R1b, BANB-131): 2개 이상만 점수 + 세대수 100 미만 회전율 제외
--   모두 30평대·입지 없음(주변 시설 빠짐) → 가격 방어·회전율 2항목만 본다
--   g99 99세대 0.90·0.10 / g100 100세대 0.80·0.10 / gl 세대수 없음·대장 150세대 0.70·0.30 / g1·g1b 1,000세대 가격 방어만
--   가격 방어 백분위(5개): 0.95 100 · 0.90 80 · 0.80 60 · 0.70 40 · 0.60 20
--   회전율(값 있는 후보 2개: g100·gl, 구간 후보 10개 미만 → 전체): 0.10 50 · 0.30 100
-- ---------------------------------------------------------------------------
truncate public.complexes cascade;
delete from k;
select pg_temp.cx('G99', '11680', 99); select pg_temp.at('g99', 'G99', 84.0, 100000); select pg_temp.mm('g99', 0.90, 0.10);
select pg_temp.cx('G100', '11680', 100); select pg_temp.at('g100', 'G100', 84.0, 100000); select pg_temp.mm('g100', 0.80, 0.10);
select pg_temp.cx('GL', '11680', null); select pg_temp.at('gl', 'GL', 84.0, 100000); select pg_temp.mm('gl', 0.70, 0.30);
update public.complexes set floor_area_ratio_source = 'no_value', building_coverage_ratio_source = 'no_value', ratio_checked_at = now(),
  ledger_counts_checked_at = now(), ledger_households = 150, ledger_households_source = 'recap', ledger_parking_source = 'no_value' where id = (select id from k where name = 'GL');
select pg_temp.cx('G1', '11680', 1000); select pg_temp.at('g1', 'G1', 84.0, 100000); select pg_temp.mm('g1', 0.95, null);
select pg_temp.cx('G1b', '11680', 1000); select pg_temp.at('g1b', 'G1b', 84.0, 100000); select pg_temp.mm('g1b', 0.60, null);
set local role authenticated;
insert into res values ('rb', public.recommend_complexes());
reset role;
select is(pg_temp.item(j, 'g99') -> 'turnover' ->> 'pct', null, 'RB-05 99세대 → 회전율 빠짐') from res where case_id = 'rb';
select is(pg_temp.item(j, 'g99') -> 'turnover' ->> 'value', null, 'RB-05 99세대 → 회전율 값도 안 보냄') from res where case_id = 'rb';
select is(pg_temp.item(j, 'g99') ->> 'market', null, 'RB-05·RB-02 회전율 빠져 가격 방어만(1개) → 시장 점수 없음') from res where case_id = 'rb';
select is((pg_temp.item(j, 'g100') -> 'turnover' ->> 'pct')::numeric, 50.0000, 'RB-06 100세대 → 회전율 포함(모집단 2개)') from res where case_id = 'rb';
select is((pg_temp.item(j, 'g100') ->> 'market')::numeric, 55.0000, 'RB-01 2항목 → 시장 점수 (60 + 50) ÷ 2') from res where case_id = 'rb';
select is((pg_temp.item(j, 'gl') -> 'turnover' ->> 'pct')::numeric, 100.0000, 'RB-07 세대수 없으면 대장 세대수(150)로 판단') from res where case_id = 'rb';
select is((pg_temp.item(j, 'gl') ->> 'market')::numeric, 70.0000, 'RB-01 gl (40 + 100) ÷ 2') from res where case_id = 'rb';
select is((pg_temp.item(j, 'g1') -> 'defense' ->> 'pct')::numeric, 100.0000, 'RB-04 점수 없는 후보도 항목 백분위 모집단에 셈') from res where case_id = 'rb';
select is(pg_temp.names(j), array['gl', 'g100', 'g99', 'g1', 'g1b'], 'RB-02 1개 이하는 맨 뒤, 그 안에서는 평형 id 오름차순')
  from res where case_id = 'rb';
select is(array[(pg_temp.item(j, 'gl') ->> 'topPct')::int, (pg_temp.item(j, 'g100') ->> 'topPct')::int, (pg_temp.item(j, 'g1') ->> 'topPct')::int],
          array[50, 100, null], 'RB-03 상위 % 는 점수 있는 2개 기준, 점수 없으면 null(칩 없음)') from res where case_id = 'rb';
select is(array[(j ->> 'candidates')::int, (j ->> 'marketCandidates')::int], array[5, 2], 'RB-03 후보 5개 중 시장 점수 있는 후보 2개')
  from res where case_id = 'rb';

-- RB-08 기준값은 설정에서 읽음(100 → 99: 99세대도 회전율 포함 → 2항목 → 점수)
update public.policy_rules set value = jsonb_set(value, '{turnover_min_households}', '99') where key = 'recommend.scoring';
set local role authenticated;
insert into res values ('rb99', public.recommend_complexes());
reset role;
select is((pg_temp.item(j, 'g99') -> 'turnover' ->> 'pct')::numeric, 66.6667, 'RB-08 기준 99 → 99세대 회전율 포함') from res where case_id = 'rb99';
select is((pg_temp.item(j, 'g99') ->> 'market')::numeric, 73.3333, 'RB-08 99세대 (80 + 66.67) ÷ 2') from res where case_id = 'rb99';
select is((j ->> 'marketCandidates')::int, 3, 'RB-08 점수 있는 후보 3개') from res where case_id = 'rb99';
-- 기준값이 없으면 조용히 넘어가지 않는다
update public.policy_rules set value = value - 'turnover_min_households' where key = 'recommend.scoring';
set local role authenticated;
select throws_ok($$select public.recommend_complexes()$$, '22023', null, 'RB-08 turnover_min_households 없으면 오류');
reset role;
update public.policy_rules set value = value || '{"turnover_min_households": 100}' where key = 'recommend.scoring';

-- 인자 검사
set local role authenticated;
select throws_ok($$select public.recommend_complexes(p_buckets => array['p60'])$$, '22023', null, '없는 평형 구간 거부');
select lives_ok($$select public.recommend_complexes(p_regions => array['11110','11140','11170','11200','11215','11230','11260','11290','11305','11320'])$$,
  'RP-S6 선호 지역 10개까지(BANB-155)');
select throws_ok($$select public.recommend_complexes(p_regions => array['11110','11140','11170','11200','11215','11230','11260','11290','11305','11320','11350'])$$, '22023', null,
  'RP-S6 선호 지역 11개 거부(BANB-155)');
select throws_ok($$select public.recommend_complexes(p_prefs => array['commute'])$$, '22023', null, '근무지 없이 출퇴근 선호 거부');
select throws_ok($$select public.recommend_complexes(p_prefs => array['station', 'station'])$$, '22023', null, '같은 선호 두 번 거부');
reset role;

-- ---------------------------------------------------------------------------
-- RS. user_preferences 저장·보안
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'rec-a@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'rec-b@example.com');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select lives_ok($$insert into public.user_preferences (filters) values ('{"buckets":["p30"],"budget":true}')$$, 'B 설정 저장');
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select lives_ok($$insert into public.user_preferences (filters, commuters, preferences, excluded_complex_ids) values (
  '{"buckets":["p20","p30"],"budget":true}',
  '[{"who":"me","mode":"transit","work":{"station":"0222"}},{"who":"spouse","mode":"car","work":{"sigungu":"11680","umd":"10100"}}]',
  '{"order":["commute","station"],"off":["school"],"regions":["11680","11650"]}',
  '{1,2,3}')$$, 'A 설정 저장(user_id 기본값 = auth.uid())');
select is((select count(*)::int from public.user_preferences), 1, 'RS-01 남의 행은 안 보임');
select is((select count(*)::int from public.user_preferences where user_id = '22222222-2222-2222-2222-222222222222'), 0, 'RS-01 B 행 select 0');
update public.user_preferences set version = 2 where user_id = '22222222-2222-2222-2222-222222222222';
delete from public.user_preferences where user_id = '22222222-2222-2222-2222-222222222222';
select throws_ok($$insert into public.user_preferences (user_id) values ('22222222-2222-2222-2222-222222222222')$$, '42501', null,
  'RS-02 user_id = 남으로 insert 거부');
select throws_ok($$insert into public.user_preferences (filters) values ('{}')$$, '23505', null, 'RS-04 사용자 두 번째 행 거부');
select throws_ok($$update public.user_preferences set commuters = '[{"who":"me","mode":"transit","work":{"address":"서울 강남구 테헤란로 1"}}]'$$,
  '23514', null, 'RS-06 근무지 주소 거부');
select throws_ok($$update public.user_preferences set commuters = '[{"who":"me","mode":"transit","work":{"company":"회사"}}]'$$,
  '23514', null, 'RS-06 직장명 거부');
select throws_ok($$update public.user_preferences set commuters = '[{"who":"me","mode":"transit","work":"강남역 근처"}]'$$,
  '23514', null, 'RS-06 자유 문자열 거부');
select throws_ok($$update public.user_preferences set commuters = '[{"who":"me","mode":"transit","work":{"station":"강남 역"}}]'$$,
  '23514', null, 'RS-06 역 ID 형식만');
select throws_ok($$update public.user_preferences set commuters = '[{"who":"me","mode":"transit","work":{"sigungu":"11680"},"memo":"x"}]'$$,
  '23514', null, 'RS-06 정해진 키만');
select throws_ok($$update public.user_preferences set commuters = '[{"who":"me","mode":"transit","work":{"sigungu":"11680"}},
  {"who":"spouse","mode":"car","work":{"sigungu":"11680"}},{"who":"me","mode":"car","work":{"sigungu":"11650"}}]'$$,
  '23514', null, 'RS-07 출퇴근 3명 거부');
select throws_ok($$update public.user_preferences set commuters = '[{"who":"me","mode":"transit","work":{"sigungu":"11680"}},
  {"who":"me","mode":"car","work":{"sigungu":"11650"}}]'$$, '23514', null, 'RU-03 같은 사람 두 번 거부');
select lives_ok($$update public.user_preferences set preferences = '{"order":["region"],"regions":["11110","11140","11170","11200","11215","11230","11260","11290","11305","11320"]}'$$,
  'RS-07 선호 구 10개 저장(BANB-155)');
select throws_ok($$update public.user_preferences set preferences = '{"order":["region"],"regions":["11110","11140","11170","11200","11215","11230","11260","11290","11305","11320","11350"]}'$$,
  '23514', null, 'RS-07 선호 구 11개 거부(BANB-155)');
select throws_ok($$update public.user_preferences set preferences = '{"order":["station"],"off":["station"]}'$$,
  '23514', null, '켜진 선호와 끈 선호 겹침 거부');
select throws_ok($$update public.user_preferences set excluded_complex_ids = array(select generate_series(1, 101))$$,
  '23514', null, 'RS-07 뺀 단지 101개 거부');
select lives_ok($$update public.user_preferences set excluded_complex_ids = array(select generate_series(1, 100))$$, '뺀 단지 100개까지');
select throws_ok($$update public.user_preferences set filters = '{"rooms":3}'$$, '23514', null, 'RF-15 방 개수 같은 다른 키 거부');
select throws_ok($$update public.user_preferences set filters = '{"buckets":["p30","p30"]}'$$, '23514', null, '같은 구간 두 번 거부');
reset role;
select is((select version from public.user_preferences where user_id = '22222222-2222-2222-2222-222222222222'), 1::smallint,
  'RS-01 A 가 B 행 update 못 함');
select is((select count(*)::int from public.user_preferences where user_id = '22222222-2222-2222-2222-222222222222'), 1,
  'RS-01 A 가 B 행 delete 못 함');
delete from auth.users where id = '11111111-1111-1111-1111-111111111111';
select is((select count(*)::int from public.user_preferences where user_id = '11111111-1111-1111-1111-111111111111'), 0,
  'RS-05 계정 삭제 시 함께 삭제');

select * from finish();
rollback;

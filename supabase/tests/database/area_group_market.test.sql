-- 평형 묶기 ②: 추천 시장 지표·후보를 평형 그룹 기준으로 (BANB-144, QA docs/qa/tc-area-group-v1.md AK)
-- 실행: npm run db:test (로컬 Supabase 필요). 오늘 = 2026-12-04(KST)
--
-- 표본 단지 G(1,000세대, 강남구 11680)
--   ga 59.99 : 2026-01-10·02-10·03-10 100,000 / 07-01 104,000
--   gb 60.00 : 2025-10-17 65,000 직거래 / 2026-05-01 60,000 / 08-01 106,000
--   gc 84.00 : 2026-10-01 200,000
--   → 그룹 {ga, gb}(대표 ga: 7년 거래 4 > 3) + {gc}
--   gb 의 05-01 60,000 은 gb 혼자면 직전 12개월 비교 대상 0건(판정 안 함 → 남음),
--   그룹으로 합치면 ga 1~3월 3건(중앙값 100,000) 대비 −40% → 이상치(빠짐). 직거래 65,000 은 어느 쪽이든 빠짐.
--   그룹 현재가 = 6개월(2026-06-04 초과) 유효 104,000·106,000 중앙값 105,000 / 12개월 유효 = ga 4 + gb 1 = 5 / 전고점 106,000
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

truncate public.complexes cascade;

create temp table k (name text primary key, id integer);
grant all on k to authenticated;

create function pg_temp.cx(p_name text, p_hh integer) returns integer language sql as $$
  with c as (
    insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun, lat, lng, households)
    values ('T-' || p_name, p_name, '11680', '10100', '1', 1, 0, 37.5, 127.0, p_hh)
    returning id)
  insert into k select p_name, id from c returning id
$$;
create function pg_temp.at(p_name text, p_cx text, p_area numeric) returns integer language sql as $$
  with a as (
    insert into public.area_types (complex_id, exclusive_area)
    values ((select id from k where name = p_cx), p_area)
    returning id)
  insert into k select p_name, id from a returning id
$$;
create function pg_temp.tr(p_at text, p_d date, p_p integer, p_direct boolean default false) returns void language sql as $$
  insert into public.trades_recent (area_type_id, contract_date, price, is_direct, floor)
  values ((select id from k where name = p_at), p_d, p_p, p_direct, 5)
$$;
create function pg_temp.id(p_name text) returns integer language sql as $$ select id from k where name = p_name $$;
create function pg_temp.m(p_at text) returns public.area_market_metrics language sql as $$
  select * from public.area_market_metrics where area_type_id = pg_temp.id(p_at)
$$;

select pg_temp.cx('G', 1000);
select pg_temp.at('ga', 'G', 59.99); select pg_temp.at('gb', 'G', 60.00); select pg_temp.at('gc', 'G', 84.00);
select pg_temp.tr('ga', '2026-01-10', 100000); select pg_temp.tr('ga', '2026-02-10', 100000); select pg_temp.tr('ga', '2026-03-10', 100000);
select pg_temp.tr('ga', '2026-07-01', 104000);
select pg_temp.tr('gb', '2025-10-17', 65000, true); select pg_temp.tr('gb', '2026-05-01', 60000); select pg_temp.tr('gb', '2026-08-01', 106000);
select pg_temp.tr('gc', '2026-10-01', 200000);
-- 단지 H: 타입 1개(회귀 기준)
select pg_temp.cx('H', 500);
select pg_temp.at('h', 'H', 84.97);
select pg_temp.tr('h', '2026-01-10', 100000); select pg_temp.tr('h', '2026-07-01', 110000); select pg_temp.tr('h', '2026-09-01', 90000);

-- 요약·그룹(일일 수집 경로와 같은 함수)
select public.refresh_area_type_summary(array(select id from public.area_types), date '2026-12-04');

select is((select area_type_ids from public.area_groups where pg_temp.id('ga') = any (area_type_ids)),
          array[pg_temp.id('ga'), pg_temp.id('gb')], '표본: ga·gb 한 그룹');
select is((select rep_area_type_id from public.area_groups where id = pg_temp.id('ga')), pg_temp.id('ga'), '표본: 대표 ga(거래 4 > 3)');

-- 그룹 id 가 아닌 옛 타입 행(gb) — 갱신하면 지워져야 한다
insert into public.area_market_metrics (area_type_id, current_price, peak_price, defense_ratio, valid_trades_12m)
values (pg_temp.id('gb'), 60000, 60000, 1, 2);

select lives_ok($$select public.refresh_area_market_metrics(date '2026-12-04')$$, '시장 지표 갱신 실행');

-- ---------------------------------------------------------------------------
-- AK-02~04 그룹 시장 지표
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.area_market_metrics), (select count(*)::int from public.area_groups), 'AK 그룹마다 1행');
select is((select count(*)::int from public.area_market_metrics where area_type_id = pg_temp.id('gb')), 0,
          'AK 그룹 id 가 아닌 옛 타입 행은 지움');
select is((pg_temp.m('ga')).current_price, 105000, 'AK-02 현재가 = 그룹 6개월 유효 거래(104,000·106,000) 중앙값');
select is((pg_temp.m('ga')).valid_trades_12m, 5::smallint,
          'AK-03 12개월 유효 = 합친 거래(gb 05-01 60,000 은 합친 직전 거래 대비 이상치로 빠짐, 직거래 빠짐)');
select is((pg_temp.m('ga')).peak_price, 106000, 'AK-03 전고점 = 합친 유효 거래 최고');
select is((pg_temp.m('ga')).defense_ratio, 0.9906, 'AK-03 방어율 = 105,000 ÷ 106,000');
select is((pg_temp.m('ga')).complex_turnover, 0.006, 'AK-07 회전율 = 단지 12개월 유효 합(그룹 5 + gc 1) ÷ 1,000세대');
select ok((select bool_and(m.current_price <> 65000 and m.peak_price <> 65000) from public.area_market_metrics m), 'AK-04 직거래 65,000 은 어디에도 없음');
-- AK-09 타입 1개 그룹: 타입 단위였을 때와 같은 값(현재가 = 07-01·09-01 중앙값 100,000, 전고점 110,000, 12개월 3건)
select is((pg_temp.m('h')).current_price, 100000, 'AK-09 타입 1개 그룹 현재가 그대로');
select is((pg_temp.m('h')).peak_price, 110000, 'AK-09 타입 1개 그룹 전고점 그대로');
select is((pg_temp.m('h')).valid_trades_12m, 3::smallint, 'AK-09 타입 1개 그룹 12개월 유효 그대로');
select is((pg_temp.m('h')).complex_turnover, 0.006, 'AK-09 타입 1개 단지 회전율 3 ÷ 500');

-- ---------------------------------------------------------------------------
-- AK-01·05 추천 후보 = 그룹 1개당 1개
-- ---------------------------------------------------------------------------
create temp table res (case_id text primary key, j jsonb);
grant all on res to authenticated;
create function pg_temp.item(p_res jsonb, p_at text) returns jsonb language sql as $$
  select i from jsonb_array_elements(p_res -> 'items') i where (i ->> 'id')::int = pg_temp.id(p_at)
$$;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into res values ('all', public.recommend_complexes());
insert into res values ('p20', public.recommend_complexes(p_buckets => array['p20']));
insert into res values ('bud_in', public.recommend_complexes(p_budget => '{"area_over":85,"limits":{"11680":[106000,106000]}}'));
insert into res values ('bud_out', public.recommend_complexes(p_budget => '{"area_over":85,"limits":{"11680":[105999,105999]}}'));
reset role;

select is((j ->> 'candidates')::int, 3, 'AK-05 후보 = 그룹 수(G 2 + H 1), 타입 수 4 아님') from res where case_id = 'all';
select is((select count(*)::int from jsonb_array_elements(j -> 'items') i where (i ->> 'complexId')::int = pg_temp.id('G')), 2,
          'AK-01 G 단지 결과 2줄(25평대 1줄)') from res where case_id = 'all';
select is(pg_temp.item(j, 'gb'), null, 'AK-01 대표가 아닌 타입은 따로 나오지 않음') from res where case_id = 'all';
select is(pg_temp.item(j, 'ga') -> 'typeIds', jsonb_build_array(pg_temp.id('ga'), pg_temp.id('gb')), 'AK-01 결과 id = 대표, typeIds = 구성 타입')
  from res where case_id = 'all';
select is((pg_temp.item(j, 'ga') ->> 'exclusiveArea')::numeric, 59.99, '카드 전용 = 그룹 최소') from res where case_id = 'all';
select is((pg_temp.item(j, 'ga') ->> 'exclusiveMax')::numeric, 60.00, '카드 전용 최대') from res where case_id = 'all';
select is((pg_temp.item(j, 'ga') ->> 'latestPrice')::int, 106000, '카드 최근가 = 그룹 최근가(gb 08-01)') from res where case_id = 'all';
select is((pg_temp.item(j, 'ga') -> 'defense' ->> 'current')::int, 105000, '카드 시장 지표 = 그룹 지표') from res where case_id = 'all';
select is((pg_temp.item(j, 'ga') -> 'defense' ->> 'trades12')::int, 5, '카드 12개월 유효 = 그룹') from res where case_id = 'all';
select is(pg_temp.item(j, 'h') -> 'typeIds', jsonb_build_array(pg_temp.id('h')), '타입 1개 그룹 결과 id = 그 타입') from res where case_id = 'all';
select is((j ->> 'candidates')::int, 1, 'AK 평형 구간은 그룹 최소 전용 기준(59.99 → 20평대)') from res where case_id = 'p20';
select is((j ->> 'candidates')::int, 2, 'AK 예산 = 그룹 최근가 106,000 ≤ 106,000 → 남음(gc 200,000 빠짐, h 90,000 남음)') from res where case_id = 'bud_in';
select isnt(pg_temp.item(j, 'ga'), null, 'AK 예산 한도 = 그룹 최근가 → 그룹 남음') from res where case_id = 'bud_in';
select is(pg_temp.item(j, 'ga'), null, 'AK 예산 = 그룹 최근가 기준(타입 ga 최근가 104,000 이 아님) → 한도 105,999 면 빠짐') from res where case_id = 'bud_out';

-- ---------------------------------------------------------------------------
-- BANB-152 바뀐 행만 갱신 + 실행 중 DB 크기 기록
--   같은 트랜잭션이라 now() 가 같으므로, computed_at 을 옛 시각으로 돌려 두고 "안 바뀐 행은 그대로"를 본다
-- ---------------------------------------------------------------------------
update public.area_market_metrics set computed_at = timestamptz '2026-12-01 08:00+09';
create temp table rr (step text primary key, r jsonb);
insert into rr select 'same', public.refresh_area_market_metrics(date '2026-12-04');
select is((select (r ->> 'rows_written')::int from rr where step = 'same'), 0, 'BANB-152 값이 같으면 쓰지 않음(rows_written 0)');
select is((select (r ->> 'rows_unchanged')::int from rr where step = 'same'), (select count(*)::int from public.area_groups),
          'BANB-152 rows_unchanged = 그룹 수');
select is((select count(*)::int from public.area_market_metrics where computed_at <> timestamptz '2026-12-01 08:00+09'), 0,
          'BANB-152 안 바뀐 행은 computed_at 그대로');
select ok((select (r ->> 'db_peak_bytes')::bigint >= (r ->> 'db_start_bytes')::bigint and (r ->> 'batches')::int = 8 from rr where step = 'same'),
          'BANB-152 detail 에 실행 전·최대 DB 크기와 묶음 수');

-- 단지 H 에 거래 1건 추가 → 그룹 h 만 바뀜(현재가 중앙값·12개월 수·회전율). 단지 G 그룹은 그대로
select pg_temp.tr('h', '2026-11-01', 104000);
insert into rr select 'one', public.refresh_area_market_metrics(date '2026-12-04');
select is((select (r ->> 'rows_updated')::int from rr where step = 'one'), 1, 'BANB-152 바뀐 그룹 1행만 UPDATE');
select is((select (r ->> 'rows_unchanged')::int from rr where step = 'one'), (select count(*)::int from public.area_groups) - 1,
          'BANB-152 나머지는 rows_unchanged');
select is((select array_agg(area_type_id order by area_type_id) from public.area_market_metrics where computed_at = now()),
          array[pg_temp.id('h')], 'BANB-152 computed_at = 값이 바뀐 행만 이번 시각');
select is((pg_temp.m('h')).valid_trades_12m, 4::smallint, 'BANB-152 바뀐 값 반영(12개월 유효 3 → 4)');
select is((pg_temp.m('h')).current_price, 104000, 'BANB-152 바뀐 값 반영(현재가 = 07-01·09-01·11-01 중앙값 104,000)');

-- 새 그룹은 INSERT
delete from public.area_market_metrics where area_type_id = pg_temp.id('gc');
insert into rr select 'ins', public.refresh_area_market_metrics(date '2026-12-04');
select is((select (r ->> 'rows_inserted')::int from rr where step = 'ins'), 1, 'BANB-152 없던 그룹 행은 INSERT');
select is((pg_temp.m('gc')).current_price, 200000, 'BANB-152 넣은 행 값');

select * from finish();
rollback;

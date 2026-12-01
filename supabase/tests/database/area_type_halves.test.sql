-- 반기 요약·전고점·전전고점·백필 테스트 (BANB-71). 실행: npm run db:test (로컬 Supabase, 빈 DB)
-- QA 케이스: tc-screens-v1.1 D-2(고점)·D-3(장기 차트)의 데이터 케이스. 기준일은 2026-12-01(원본 반기 = 28 이후).
begin;
create extension if not exists pgtap with schema extensions;

select plan(74);

-- 거래 1건 json (ingest_trades 형식)
create function pg_temp.tr(p_apt text, p_area numeric, p_date text, p_price integer,
                           p_floor integer default 5, p_cancel text default null)
returns jsonb language sql as $$
  select jsonb_build_object('apt_seq', p_apt, 'apt_name', p_apt, 'exclusive_area', p_area, 'contract_date', p_date,
    'price', p_price, 'floor', p_floor, 'is_direct', false, 'cancelled_on', p_cancel, 'dong', '101')
$$;
-- 백필 거래 1건 json (ingest_history_trades 형식)
create function pg_temp.hr(p_apt text, p_area numeric, p_date text, p_price integer, p_build_year integer,
                           p_cancel boolean default false, p_floor integer default 5)
returns jsonb language sql as $$
  select jsonb_build_object('apt_seq', p_apt, 'exclusive_area', p_area, 'contract_date', p_date, 'price', p_price,
    'floor', p_floor, 'dong', '101', 'build_year', p_build_year, 'is_cancelled', p_cancel)
$$;
create function pg_temp.at(p_apt text)
returns integer language sql as $$
  select a.id from public.area_types a join public.complexes c on c.id = a.complex_id
  where c.apt_seq = p_apt order by a.exclusive_area limit 1
$$;
-- 평형의 반기 1개 요약 (건수, 최고, 최고일, 최저, 중앙값). 없으면 행 없음
create function pg_temp.slot(p_apt text, p_half integer)
returns table (cnt integer, mx integer, mxd date, mn integer, med integer) language sql as $$
  select u.trade_count, u.max_price, u.max_date, u.min_price, u.median_price
  from public.area_type_halves x cross join lateral public.unpack_half_stats(x.stats) u
  where x.area_type_id = pg_temp.at(p_apt) and u.half_no = p_half
$$;
create function pg_temp.peaks(p_apt text)
returns table (peak integer, peak_d date, early integer, early_d date) language sql as $$
  select peak_price, peak_date, early_peak_price, early_peak_date from public.area_types where id = pg_temp.at(p_apt)
$$;
create procedure pg_temp.ingest(p_rows jsonb, p_today date default date '2026-12-01')
language plpgsql as $$ begin perform public.ingest_trades('11680', p_rows, p_today); end $$;

-- ---------------------------------------------------------------------------
-- A. 반기 번호·인코딩
-- ---------------------------------------------------------------------------
select is(public.half_of(date '2006-01-01'), 0::smallint, '2006 상반기 = 0');
select is(public.half_of(date '2013-06-30'), 14::smallint, 'D-53 2013-06-30 → 2013 상반기(14)');
select is(public.half_of(date '2013-07-01'), 15::smallint, 'D-53 2013-07-01 → 2013 하반기(15)');
select is(public.half_start(15::smallint), date '2013-07-01', '반기 시작일');
select is(public.raw_half_from(date '2026-12-01'), 28::smallint, '2026-12 기준 원본 반기 = 2020 상반기부터');
select is(public.raw_half_from(date '2027-01-01'), 29::smallint, '2027-01 기준(2020-01 원본 삭제) 원본 반기 = 2020 하반기부터');
select results_eq(
  $$select * from public.unpack_half_stats(public.pack_half_stats(41::smallint, 3, 120000, date '2026-11-30', 90000, 105000))$$,
  $$values (41::smallint, 3, 120000, date '2026-11-30', 90000, 105000)$$,
  '인코딩 왕복: 반기·건수·최고·최고일(반기 마지막 날)·최저·중앙값');
select throws_ok(
  $$select public.pack_half_stats(14::smallint, 1, 1, date '2013-07-01', 1, 1)$$,
  '22023', null, '최고일이 반기 밖이면 거부');

-- ---------------------------------------------------------------------------
-- B. 권한
-- ---------------------------------------------------------------------------
select ok(has_table_privilege('anon', 'public.area_type_halves', 'select'), '반기 요약 공개 읽기(anon)');
select ok(not has_table_privilege('anon', 'public.area_type_halves', 'insert')
          and not has_table_privilege('authenticated', 'public.area_type_halves', 'update')
          and not has_table_privilege('authenticated', 'public.area_type_halves', 'delete'),
  '반기 요약 쓰기 권한 없음(anon·authenticated)');
select ok(has_table_privilege('service_role', 'public.area_type_halves', 'select'), 'service_role GRANT');
select ok(not has_table_privilege('anon', 'public.trades_history_staging', 'select')
          and not has_table_privilege('authenticated', 'public.trades_history_staging', 'select'),
  '백필 임시 보관은 비공개');
select ok(has_function_privilege('anon', 'public.area_type_half_series(integer, date)', 'execute'),
  '조회 함수는 anon 실행 가능');
select ok(not has_function_privilege('anon', 'public.ingest_history_trades(jsonb)', 'execute')
          and not has_function_privilege('authenticated', 'public.finalize_history_half(smallint, date)', 'execute')
          and not has_function_privilege('authenticated', 'public.refresh_area_type_halves(integer[], date)', 'execute')
          and not has_function_privilege('anon', 'public.rebuild_area_type_halves(date)', 'execute'),
  '쓰기 함수는 anon·authenticated 실행 불가');
select ok(has_function_privilege('service_role', 'public.ingest_history_trades(jsonb)', 'execute')
          and has_function_privilege('service_role', 'public.finalize_history_half(smallint, date)', 'execute'),
  '백필 함수는 service_role 실행 가능');

-- ---------------------------------------------------------------------------
-- C. 원본 반기 (ingest_trades → 자동 갱신)
-- ---------------------------------------------------------------------------
call pg_temp.ingest(jsonb_build_array(
  -- 2025 상반기(38): 9억·10억·12억 + 해제 13억
  pg_temp.tr('M', 84, '2025-02-01', 90000), pg_temp.tr('M', 84, '2025-03-01', 100000),
  pg_temp.tr('M', 84, '2025-04-01', 120000), pg_temp.tr('M', 84, '2025-05-01', 130000, 5, '2025-06-01'),
  -- 2025 하반기(39): 9·10·11·12억
  pg_temp.tr('M', 84, '2025-07-01', 90000), pg_temp.tr('M', 84, '2025-08-01', 100000),
  pg_temp.tr('M', 84, '2025-09-01', 110000), pg_temp.tr('M', 84, '2025-12-31', 120000),
  -- 2024 상반기(36): 1건(나중에 해제), 2026 하반기(41): 진행 중
  pg_temp.tr('M', 84, '2024-03-01', 95000), pg_temp.tr('M', 84, '2026-11-15', 115000)));

select results_eq($$select * from pg_temp.slot('M', 38)$$,
  $$values (3, 120000, date '2025-04-01', 90000, 100000)$$,
  'D-51·D-56 홀수 3건 중앙값 10억, 해제 13억은 최고·건수에서 제외');
select results_eq($$select * from pg_temp.slot('M', 39)$$,
  $$values (4, 120000, date '2025-12-31', 90000, 105000)$$,
  'D-52 짝수 4건 중앙값 = 가운데 두 값 평균 10억 5,000만');
select results_eq($$select * from pg_temp.peaks('M')$$,
  $$values (120000, date '2025-04-01', null::integer, null::date)$$,
  'D-29 전고점 12억(먼저 도달한 2025-04-01), 2006~2012 거래 없음 → 전전고점 null');

-- 중앙값 만원 미만 내림(Q21): 짝수 건 평균이 .5 만원이면 내린다
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('F', 84, '2025-02-01', 30001), pg_temp.tr('F', 84, '2025-03-01', 30002)));
select is((select med from pg_temp.slot('F', 38)), 30001, '중앙값 30,001.5만 → 만원 미만 내림 30,001만');

-- D-23·D-24·D-25 같은 가격, 같은 날 2건, 먼저 도달한 거래 해제
call pg_temp.ingest(jsonb_build_array(
  pg_temp.tr('N', 59, '2021-08-10', 120000, 3), pg_temp.tr('N', 59, '2022-01-05', 120000, 7),
  pg_temp.tr('N', 59, '2022-01-05', 120000, 9)));
select results_eq($$select peak, peak_d from pg_temp.peaks('N')$$, $$values (120000, date '2021-08-10')$$,
  'D-23 같은 가격이면 먼저 도달한 날짜(2021-08-10)');
select results_eq($$select cnt, mx, mxd from pg_temp.slot('N', 32)$$, $$values (2, 120000, date '2022-01-05')$$,
  'D-24 같은 날 같은 가격 2건: 건수 2, 날짜 1개');
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('N', 59, '2021-08-10', 120000, 3, '2021-09-01')));
select results_eq($$select peak, peak_d from pg_temp.peaks('N')$$, $$values (120000, date '2022-01-05')$$,
  'D-25 2021-08-10 해제 → 전고점 날짜 2022-01-05');
select is((select count(*)::int from pg_temp.slot('N', 31)), 0, 'D-25 해제로 빈 2021 하반기는 요약에서 빠짐');

-- D-26 전고점 해제 → 다른 반기의 2위로 내려감, 그 반기 최고·건수 갱신
call pg_temp.ingest(jsonb_build_array(
  pg_temp.tr('R', 84, '2021-10-15', 120000), pg_temp.tr('R', 84, '2021-11-01', 100000),
  pg_temp.tr('R', 84, '2022-03-02', 115000)));
select is((select peak from pg_temp.peaks('R')), 120000, 'D-26 해제 전 전고점 12억');
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('R', 84, '2021-10-15', 120000, 5, '2021-12-01')));
select results_eq($$select peak, peak_d from pg_temp.peaks('R')$$, $$values (115000, date '2022-03-02')$$,
  'D-26 해제 후 전고점 11억 5,000만(2022-03-02)');
select results_eq($$select cnt, mx from pg_temp.slot('R', 31)$$, $$values (1, 100000)$$,
  'D-26 2021 하반기 요약: 최고 = 그 반기 2위 10억, 건수 2 → 1');

-- D-27 반기 안 유일 거래 해제 → 그 반기 비움
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('M', 84, '2024-03-01', 95000, 5, '2024-04-01')));
select is((select count(*)::int from pg_temp.slot('M', 36)), 0, 'D-27 2024 상반기 유일 거래 해제 → 요약에서 빠짐');

-- D-28 2013년 이후 유효 거래가 해제 후 0건
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('S', 84, '2023-03-01', 80000)));
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('S', 84, '2023-03-01', 80000, 5, '2023-04-01')));
select results_eq($$select * from pg_temp.peaks('S')$$, $$values (null::integer, null::date, null::integer, null::date)$$,
  'D-28 유효 거래 0건 → 전고점·전전고점 null');
select is((select count(*)::int from public.area_type_halves where area_type_id = pg_temp.at('S')), 0,
  'D-28 유효 거래 없는 평형은 요약 행 없음');

-- D-31 최근 1건 해제 → 현재가 = 직전 유효 거래
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('M', 84, '2026-11-15', 115000, 5, '2026-11-25')));
select results_eq($$select latest_price, latest_date from public.area_types where id = pg_temp.at('M')$$,
  $$values (120000, date '2025-12-31')$$, 'D-31 현재가 = 직전 유효 거래');

-- D-40 신고가 유입: 전고점·그 반기 갱신, 다른 반기는 그대로
create temp table t_m_before on commit drop as
select u.* from public.area_type_halves x cross join lateral public.unpack_half_stats(x.stats) u
where x.area_type_id = pg_temp.at('M') and u.half_no <> 41;
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('M', 84, '2026-11-20', 135000)));
select results_eq($$select peak, peak_d from pg_temp.peaks('M')$$, $$values (135000, date '2026-11-20')$$,
  'D-40 신고가 13억 5,000만 → 전고점 갱신');
select results_eq($$select cnt, mx from pg_temp.slot('M', 41)$$, $$values (1, 135000)$$,
  'D-40 해당 반기(2026 하반기) 갱신');
select set_eq(
  $$select u.* from public.area_type_halves x cross join lateral public.unpack_half_stats(x.stats) u
    where x.area_type_id = pg_temp.at('M') and u.half_no <> 41$$,
  $$select * from t_m_before$$, 'D-40 다른 반기 값은 그대로');

-- ---------------------------------------------------------------------------
-- D. 2006~2019 백필 (ingest_history_trades → finalize_history_half)
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, build_year) values
  ('H-1', 'H-1', '11680', 2005), ('H-2', 'H-2', '11680', 2000), ('H-3', 'H-3', '11680', 2004),
  ('H-RB', 'H-RB', '11680', 2018), ('H-NULL', 'H-NULL', '11680', null), ('H-4', 'H-4', '11680', 2010),
  ('H-EMPTY', 'H-EMPTY', '11680', 2001);
insert into public.area_types (complex_id, exclusive_area)
select id, 84 from public.complexes where apt_seq like 'H-%';

-- 7년 원본: H-2 2013년 이후 9억, H-4 2020-01 10억·2024 12억
call pg_temp.ingest(jsonb_build_array(
  pg_temp.tr('H-2', 84, '2024-05-01', 90000),
  pg_temp.tr('H-4', 84, '2020-01-10', 100000), pg_temp.tr('H-4', 84, '2024-06-01', 120000)));

create temp table t_hist on commit drop as
select jsonb_build_array(
  pg_temp.hr('H-1', 84, '2012-12-31', 100000, 2005),            -- D-20 전전고점
  pg_temp.hr('H-1', 84, '2013-01-01', 110000, 2005),            -- D-20 전고점 (D-42 건축연도 같음 → 포함)
  pg_temp.hr('H-1', 84, '2008-03-01', 60000, null),             -- D-43 거래 건축연도 없음 → 포함·따로 셈
  pg_temp.hr('H-1', 84, '2009-01-01', 200000, 2005, true),      -- 해제 → 요약·고점 제외
  pg_temp.hr('H-2', 84, '2012-12-31', 120000, 2000),            -- D-21
  pg_temp.hr('H-3', 84, '2006-01-01', 80000, 2004),             -- D-22
  pg_temp.hr('H-3', 84, '2005-12-31', 90000, 2004),             -- D-22 2005년 → 범위 밖
  pg_temp.hr('H-RB', 84, '2007-05-01', 150000, 1979),           -- D-41 재건축 전 건물 → 제외
  pg_temp.hr('H-NULL', 84, '2010-01-01', 70000, 1999),          -- D-43 단지 건축연도 없음 → 포함·따로 셈
  pg_temp.hr('H-X', 84, '2010-01-01', 70000, 1999),             -- D-44 없는 단지 → 버림
  pg_temp.hr('H-1', 99.99, '2010-01-01', 70000, 2005),          -- D-44 없는 평형 → 버림
  pg_temp.hr('H-4', 84, '2018-05-01', 130000, 2010),            -- D-39
  pg_temp.hr('H-4', 84, '2019-12-15', 100000, 2010),            -- D-59
  pg_temp.hr('H-1', 84, '2012-12-31', 100000, 2005)             -- 같은 응답 안 중복 → 1건
) as rows;

create temp table t_at_count on commit drop as select count(*) as n from public.area_types;

select is(public.ingest_history_trades((select rows from t_hist)),
  '{"rows": 14, "out_of_range": 1, "unmatched": 2, "rebuild_excluded": 1, "build_year_unknown": 2, "cancelled": 1, "staged": 9}'::jsonb,
  'D-41·D-43·D-44 백필 건수: 범위 밖 1, 미매칭 2, 재건축 1, 건축연도 없음 2(포함), 중복 합침');
select is((select count(*) from public.area_types), (select n from t_at_count), 'D-44 미매칭 거래로 새 평형이 생기지 않음');
select is(public.ingest_history_trades((select rows from t_hist)) ->> 'staged', '0',
  '같은 달을 다시 받아도 두 번 세지 않음(재시도 안전)');
select is(public.ingest_history_trades(jsonb_build_array(pg_temp.hr('H-3', 84, '2006-01-01', 80000, 2004, true))) ->> 'staged',
  '0', '같은 키가 해제로 다시 와도 유효 거래 유지');
select is((select count(*)::int from public.trades_history_staging), 9, '임시 보관 9건');
select throws_ok($$select public.finalize_history_half(28::smallint, date '2026-12-01')$$, '22023', null,
  '원본 반기(28~)는 백필로 덮어쓰지 않음');

select is((select count(*)::int from generate_series(0, 27) h,
           lateral public.finalize_history_half(h::smallint, date '2026-12-01')), 28, '반기 0~27 마감');
select is((select count(*)::int from public.trades_history_staging), 0, '마감 후 임시 보관 비움(원본은 버림)');

select results_eq($$select * from pg_temp.peaks('H-1')$$,
  $$values (110000, date '2013-01-01', 100000, date '2012-12-31')$$,
  'D-20 전전고점 10억(2012-12-31) / 전고점 11억(2013-01-01), 해제 20억 제외');
select results_eq($$select * from pg_temp.peaks('H-2')$$,
  $$values (90000, date '2024-05-01', 120000, date '2012-12-31')$$,
  'D-21 2012년 12억은 전고점으로 넘어가지 않음 → 전고점 9억');
select results_eq($$select early, early_d from pg_temp.peaks('H-3')$$, $$values (80000, date '2006-01-01')$$,
  'D-22 전전고점 8억(2006-01-01), 2005년 거래 없음');
select results_eq($$select u.half_no, u.trade_count from public.area_type_halves x
  cross join lateral public.unpack_half_stats(x.stats) u where x.area_type_id = pg_temp.at('H-3')$$,
  $$values (0::smallint, 1)$$, 'D-22 요약은 2006 상반기 1건뿐(2005년 거래 없음)');
select results_eq($$select * from pg_temp.peaks('H-RB')$$, $$values (null::integer, null::date, null::integer, null::date)$$,
  'D-41 재건축 전 거래만 있으면 전전고점 null, 반기 비움');
select is((select early from pg_temp.peaks('H-NULL')), 70000, 'D-43 단지 건축연도 없음 → 포함');
select is((select cnt from pg_temp.slot('H-1', 4)), 1, 'D-43 거래 건축연도 없음 → 포함');
select is((select count(*)::int from pg_temp.slot('H-1', 6)), 0, '해제만 있는 반기(2009 상반기)는 비움');
select results_eq($$select peak, peak_d, early from pg_temp.peaks('H-4')$$, $$values (130000, date '2018-05-01', null::integer)$$,
  'D-39 백필 2018년 13억 > 7년 원본 최고 12억 → 전고점 13억(2018-05-01)');
select results_eq(
  $$select h, (select cnt from pg_temp.slot('H-4', h)) from (values (27), (28)) v (h)$$,
  $$values (27, 1), (28, 1)$$, 'D-59 2019-12(백필)은 2019 하반기, 2020-01(원본)은 2020 상반기에 1회씩');
select results_eq($$select * from pg_temp.peaks('H-EMPTY')$$, $$values (null::integer, null::date, null::integer, null::date)$$,
  'D-30 거래 0건 평형 → 두 고점 null');

-- 백필 뒤 원본 반기 재계산이 고정 반기(백필 값)를 지우지 않는다
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('H-4', 84, '2026-11-01', 125000)));
select is((select cnt from pg_temp.slot('H-4', 24)), 1, '일일 수집 뒤에도 백필 반기 유지');

-- ---------------------------------------------------------------------------
-- E. 월 삭제 작업·값 맞춤
-- ---------------------------------------------------------------------------
-- A-1: 2020 상반기(28) 원본 2건, 2025 상반기(38) 거래 2건(나중에 하나는 배열, 하나는 recent)
call pg_temp.ingest(jsonb_build_array(
  pg_temp.tr('A-1', 84, '2020-01-10', 100000), pg_temp.tr('A-1', 84, '2020-03-01', 110000),
  pg_temp.tr('A-1', 84, '2025-02-10', 100000), pg_temp.tr('A-1', 84, '2025-05-10', 105000)));
-- A-2: 요약 없이 원본만 있는 7년 넘은 거래(D-61)
insert into public.complexes (apt_seq, name, sigungu_code, build_year) values ('A-2', 'A-2', '11680', 2000);
insert into public.area_types (complex_id, exclusive_area) select id, 84 from public.complexes where apt_seq = 'A-2';
insert into public.trades_archive (area_type_id, year, trades)
values (pg_temp.at('A-2'), 2020, array[public.pack_archived_trade(date '2020-02-01', 50000, 3::smallint, false, false)]);

create temp table t_a1_28 on commit drop as select * from pg_temp.slot('A-1', 28);
select results_eq($$select cnt, mx, mn, med from t_a1_28$$, $$values (2, 110000, 100000, 105000)$$,
  '2020 상반기 요약(원본 6개월 다 있음)');

-- 2027-03-01: recent 기준 2025-04-01 → 2025-02-10 배열로 이관 / 7년 기준 2020-04-01 → 2020-01·03 원본 삭제 대상
select results_eq(
  $$select (r ->> 'kept_without_summary')::int, (r ->> 'deleted_archive_rows')::int >= 1
    from (select public.archive_trades(date '2027-03-01') as r) s$$,
  $$values (1, true)$$, 'D-61 요약 없는 A-2 2020년 행은 남기고(1), 요약 있는 행은 삭제');
select is((select count(*)::int from public.trades_7y where area_type_id = pg_temp.at('A-2')), 1,
  'D-61 요약이 없는 반기의 7년 넘은 원본은 지우지 않음');
select is((select count(*)::int from public.trades_7y where area_type_id = pg_temp.at('A-1') and contract_date < date '2020-04-01'), 0,
  'D-60 A-1 2020-01·03 원본은 삭제됨');
select set_eq($$select * from pg_temp.slot('A-1', 28)$$, $$select * from t_a1_28$$,
  'D-60 원본 삭제 뒤에도 2020 상반기 요약 값·건수 그대로');

do $$ begin perform public.refresh_area_type_summary(array(select id from public.area_types), date '2027-03-01'); end $$;
select set_eq($$select * from pg_temp.slot('A-1', 28)$$, $$select * from t_a1_28$$,
  'D-60 원본 반기 재계산 후에도(2020 상반기는 이제 고정 반기) 값 유지');
select results_eq($$select cnt, mx, mn from pg_temp.slot('A-1', 38)$$, $$values (2, 105000, 100000)$$,
  'D-58 배열(2025-02) + recent(2025-05)에 걸친 반기: 중복·누락 없음');

-- D-57 값 맞춤: 6개월 원본이 모두 남은 반기(raw_half_from 이후) × 전체 평형, 최고·최저·건수(+중앙값·최고일)
select is((
  with raw as (
    select area_type_id, public.half_of(contract_date) as h, count(*)::int as c, max(price) as mx, min(price) as mn,
           floor(percentile_cont(0.5) within group (order by price))::int as med,
           (array_agg(contract_date order by price desc, contract_date))[1] as mxd
    from public.trades_7y
    where not is_cancelled and contract_date >= public.half_start(public.raw_half_from(date '2027-03-01'))
    group by 1, 2
  ),
  s as (
    select x.area_type_id, u.* from public.area_type_halves x cross join lateral public.unpack_half_stats(x.stats) u
    where u.half_no >= public.raw_half_from(date '2027-03-01')
  )
  select count(*)::int from raw full join s on s.area_type_id = raw.area_type_id and s.half_no = raw.h
  where raw.area_type_id is null or s.area_type_id is null
     or (raw.c, raw.mx, raw.mn, raw.med, raw.mxd) is distinct from (s.trade_count, s.max_price, s.min_price, s.median_price, s.max_date)
), 0, 'D-57 원본 반기 × 전체 평형 불일치 0건');

select ok((public.rebuild_area_type_halves(date '2027-03-01') ->> 'halves_rows_changed')::int = 0,
  '전체 재계산을 다시 돌려도 바뀌는 행 없음(증분 갱신과 같은 결과)');

-- ---------------------------------------------------------------------------
-- F. 조회 함수 (anon) + 쓰기 거부
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select is((select count(*)::int from public.area_type_half_series(pg_temp.at('M'), date '2026-12-01')), 42,
  'D-63 anon 조회: 2006 상반기~2026 하반기 42개');
select results_eq(
  $$select year, half, in_progress from public.area_type_half_series(pg_temp.at('M'), date '2026-12-01') where in_progress$$,
  $$values (2026::smallint, 2::smallint, true)$$, 'D-54 진행 중 반기 = 2026 하반기 하나');
select results_eq(
  $$select period_start, trade_count, max_price, min_price, median_price
    from public.area_type_half_series(pg_temp.at('M'), date '2026-12-01') where period_start in ('2024-01-01', '2025-07-01')
    order by period_start$$,
  $$values (date '2024-01-01', 0, null::integer, null::integer, null::integer), (date '2025-07-01', 4, 120000, 90000, 105000)$$,
  'D-55 거래 없는 반기는 0건·가격 null / 있는 반기는 값');
select is((select min(period_start) from public.area_type_half_series(pg_temp.at('M'), date '2026-12-01')), date '2006-01-01',
  'D-50 시간순 2006 상반기부터');
select is((select count(*)::int from public.area_type_half_series(-1)), 0, 'D-63 없는 평형 id → 빈 결과, 오류 없음');
select ok((select count(*) > 0 from public.area_type_halves), 'anon 이 반기 요약 테이블을 읽을 수 있음');
select results_eq(
  $$select peak_price, early_peak_price from public.area_types where id = pg_temp.at('H-1')$$,
  $$values (110000, 100000)$$, 'anon 이 전고점·전전고점 컬럼을 읽을 수 있음');

select throws_ok($$insert into public.area_type_halves (area_type_id, stats) values (1, array[1,1,1,1])$$,
  '42501', null, 'D-64 anon insert 거부');
select throws_ok($$delete from public.area_type_halves$$, '42501', null, 'D-64 anon delete 거부');
select throws_ok($$select * from public.trades_history_staging$$, '42501', null, 'anon 은 임시 보관 읽기 거부');

reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000071"}', true);
select throws_ok($$update public.area_type_halves set stats = array[1,1,1,1]$$, '42501', null, 'D-64 로그인 사용자 update 거부');
select throws_ok($$select public.ingest_history_trades('[]'::jsonb)$$, '42501', null, '로그인 사용자는 백필 함수 실행 불가');
reset role;

select * from finish();
rollback;

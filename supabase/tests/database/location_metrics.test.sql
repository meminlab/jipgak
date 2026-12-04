-- 입지 지표 테이블·저장 함수 테스트 (BANB-113, QA LDB-01~05·LN-01~05). 실행: npm run db:test (로컬 Supabase 필요)
begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

-- ---------------------------------------------------------------------------
-- LDB-01 컬럼(명세 그대로, A1b 칸까지) · PK → complexes
-- ---------------------------------------------------------------------------
select has_table('public', 'complex_location_metrics', '테이블 이름 complex_location_metrics');
select columns_are('public', 'complex_location_metrics', array[
  'complex_id', 'station_name', 'station_lines', 'station_distance_m', 'stations_1km',
  'elementary_name', 'elementary_distance_m', 'middle_name', 'middle_distance_m',
  'park_name', 'park_distance_m', 'academies_1km', 'hospitals_1km', 'mart_name', 'mart_distance_m',
  'source_dates', 'computed_at'], '명세 컬럼 그대로(A1b 칸 포함)');
select col_is_pk('public', 'complex_location_metrics', 'complex_id', 'PK complex_id');
select fk_ok('public', 'complex_location_metrics', 'complex_id', 'public', 'complexes', 'id', 'complex_id → complexes.id');
select col_type_is('public', 'complex_location_metrics', 'station_lines', 'text[]', '노선 text[]');
select col_type_is('public', 'complex_location_metrics', 'source_dates', 'jsonb', 'source_dates jsonb');

-- ---------------------------------------------------------------------------
-- LDB-02·03 권한: 읽기는 complexes 와 같음, 쓰기는 service_role(저장 함수)만
-- ---------------------------------------------------------------------------
select ok(has_table_privilege('anon', 'public.complex_location_metrics', 'select'), 'anon 읽기');
select ok(has_table_privilege('authenticated', 'public.complex_location_metrics', 'select'), 'authenticated 읽기');
select ok(not has_table_privilege('anon', 'public.complex_location_metrics', 'insert'), 'anon insert 불가');
select ok(not has_table_privilege('authenticated', 'public.complex_location_metrics', 'insert'), 'authenticated insert 불가');
select ok(not has_table_privilege('authenticated', 'public.complex_location_metrics', 'update'), 'authenticated update 불가');
select ok(not has_table_privilege('authenticated', 'public.complex_location_metrics', 'delete'), 'authenticated delete 불가');
select ok(not has_function_privilege('anon', 'public.save_location_metrics(jsonb, text[], jsonb)', 'execute'), 'anon 저장 함수 불가');
select ok(not has_function_privilege('authenticated', 'public.save_location_metrics(jsonb, text[], jsonb)', 'execute'), 'authenticated 저장 함수 불가');
select ok(has_function_privilege('service_role', 'public.save_location_metrics(jsonb, text[], jsonb)', 'execute'), 'service_role 저장 함수');
select is(
  (select relrowsecurity from pg_class where oid = 'public.complex_location_metrics'::regclass), true, 'RLS 켜짐');

-- ---------------------------------------------------------------------------
-- 준비: 단지 2개
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun, lat, lng) values
  ('L-1', '입지하나', '11710', '10100', '19', 19, 0, 37.5, 127.0),
  ('L-2', '입지둘', '11710', '10100', '20', 20, 0, 37.6, 127.1);
create temp table ids as
select (select id from public.complexes where apt_seq = 'L-1') as c1,
       (select id from public.complexes where apt_seq = 'L-2') as c2;
grant select on ids to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 저장(A1a 묶음): 행 생성, 3km 안에 없음 = 이름·거리 null + 묶음 키 있음
-- ---------------------------------------------------------------------------
select is(
  public.save_location_metrics(
    jsonb_build_array(
      jsonb_build_object('complex_id', (select c1 from ids), 'station_name', '금호역', 'station_lines', jsonb_build_array('3호선'),
        'station_distance_m', 620, 'stations_1km', 2, 'elementary_name', '금호초등학교', 'elementary_distance_m', 350,
        'middle_name', null, 'middle_distance_m', null, 'park_name', '응봉근린공원', 'park_distance_m', 400),
      jsonb_build_object('complex_id', (select c2 from ids), 'station_name', null, 'station_lines', null,
        'station_distance_m', null, 'stations_1km', 0, 'elementary_name', '둘초등학교', 'elementary_distance_m', 900,
        'middle_name', '둘중학교', 'middle_distance_m', 1500, 'park_name', null, 'park_distance_m', null)),
    array['station', 'school', 'park'],
    '{"station":"2026-06-25","school":"2026-10-01","park":"2026-11-29","store":"2026-09-30"}'::jsonb),
  2, '두 단지 저장');

select results_eq(
  $$select station_name, station_lines, station_distance_m, stations_1km::int, middle_name from public.complex_location_metrics where complex_id = (select c1 from ids)$$,
  $$values ('금호역'::text, array['3호선']::text[], 620, 2, null::text)$$, '값 그대로, 중학교 3km 안에 없음 = null');
select is(
  (select source_dates from public.complex_location_metrics where complex_id = (select c1 from ids)),
  '{"station":"2026-06-25","school":"2026-10-01","park":"2026-11-29"}'::jsonb,
  'LDB-04 source_dates: 저장한 묶음 키만(p_dates 의 다른 키는 무시)');
select is(
  (select academies_1km from public.complex_location_metrics where complex_id = (select c1 from ids)), null,
  'LN-03 A1b 칸은 계산 전 null(store 키 없음)');
select is(
  (select stations_1km::int from public.complex_location_metrics where complex_id = (select c2 from ids)), 0,
  'LN-01 역 3km 안에 없음: 개수 0, 이름 null');

-- ---------------------------------------------------------------------------
-- 재실행·다른 묶음 저장: 다른 묶음 칸은 그대로, 행 수 그대로(LDB-05)
-- ---------------------------------------------------------------------------
update public.complex_location_metrics set computed_at = now() - interval '1 day';
select is(
  public.save_location_metrics(
    jsonb_build_array(jsonb_build_object('complex_id', (select c1 from ids), 'academies_1km', 0, 'hospitals_1km', 18)),
    array['store'], '{"store":"2026-09-30"}'::jsonb),
  1, 'A1b 묶음만 저장');
select results_eq(
  $$select station_name, academies_1km::int, hospitals_1km::int, source_dates from public.complex_location_metrics where complex_id = (select c1 from ids)$$,
  $$values ('금호역'::text, 0, 18, '{"station":"2026-06-25","school":"2026-10-01","park":"2026-11-29","store":"2026-09-30"}'::jsonb)$$,
  'A1a 칸 유지 + LN-05 학원 0곳(계산함) + store 키 합침');
select is(
  public.save_location_metrics(
    jsonb_build_array(jsonb_build_object('complex_id', (select c1 from ids), 'station_name', '신금호역', 'station_lines', jsonb_build_array('5호선'),
      'station_distance_m', 500, 'stations_1km', 3)),
    array['station'], '{"station":"2026-12-31"}'::jsonb),
  1, '역만 다시 계산');
select results_eq(
  $$select station_name, elementary_name, academies_1km::int, source_dates ->> 'station', source_dates ->> 'school' from public.complex_location_metrics where complex_id = (select c1 from ids)$$,
  $$values ('신금호역'::text, '금호초등학교'::text, 0, '2026-12-31'::text, '2026-10-01'::text)$$,
  '역 칸·기준일만 바뀌고 학교·상가 칸 유지');
select is((select count(*)::int from public.complex_location_metrics where complex_id in ((select c1 from ids), (select c2 from ids))), 2, '재실행해도 단지당 1행');
select ok((select bool_and(computed_at > now() - interval '1 minute') from public.complex_location_metrics where complex_id = (select c1 from ids)), 'computed_at 갱신');

-- ---------------------------------------------------------------------------
-- 잘못된 입력·제약
-- ---------------------------------------------------------------------------
select throws_ok($$select public.save_location_metrics('{}'::jsonb, array['station'], '{"station":"2026-01-01"}')$$, '22023', null, 'p_rows 배열 아님');
select throws_ok($$select public.save_location_metrics('[]'::jsonb, array['bus'], '{"bus":"2026-01-01"}')$$, '22023', null, '모르는 묶음');
select throws_ok($$select public.save_location_metrics('[]'::jsonb, array['station'], '{}')$$, '22023', null, '기준일 없음');
select throws_ok(
  $$select public.save_location_metrics(jsonb_build_array(jsonb_build_object('complex_id', (select c1 from ids), 'station_name', '먼역',
      'station_lines', jsonb_build_array('1호선'), 'station_distance_m', 3001, 'stations_1km', 0)), array['station'], '{"station":"2026-01-01"}')$$,
  '23514', null, '3km 넘는 거리 거부');
select throws_ok(
  $$select public.save_location_metrics(jsonb_build_array(jsonb_build_object('complex_id', (select c1 from ids), 'station_name', '이름만',
      'station_lines', jsonb_build_array('1호선'), 'station_distance_m', null, 'stations_1km', 0)), array['station'], '{"station":"2026-01-01"}')$$,
  '23514', null, '이름과 거리는 같이');
select throws_ok(
  $$select public.save_location_metrics(jsonb_build_array(jsonb_build_object('complex_id', (select c1 from ids), 'station_name', null,
      'station_lines', null, 'station_distance_m', null, 'stations_1km', null)), array['station'], '{"station":"2026-01-01"}')$$,
  '23514', null, '계산한 역 묶음은 1km 안 개수 필수');

-- ---------------------------------------------------------------------------
-- LDB-02·03 실제 역할로: anon 읽기 가능, authenticated 쓰기 거부
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*)::int from public.complex_location_metrics where complex_id = (select c1 from ids)), 1, 'anon 이 읽음');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000001"}', true);
select throws_ok($$delete from public.complex_location_metrics$$, '42501', null, 'authenticated delete 거부');
reset role;

-- 단지가 지워지면 같이 지워짐
delete from public.complexes where apt_seq = 'L-2';
select is((select count(*)::int from public.complex_location_metrics where complex_id = (select c2 from ids)), 0, '단지 삭제 시 함께 삭제');

select * from finish();
rollback;

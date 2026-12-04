-- 용적률·건폐율 수집 테스트 (BANB-107, QA E7-01·E7-02·E7-04·E7-05). 실행: npm run db:test (로컬 Supabase 필요)
begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

-- ---------------------------------------------------------------------------
-- E7-01 컬럼(최종 이름, numeric·null 허용)
-- ---------------------------------------------------------------------------
select col_type_is('public', 'complexes', 'floor_area_ratio', 'numeric', '용적률 numeric');
select col_type_is('public', 'complexes', 'building_coverage_ratio', 'numeric', '건폐율 numeric');
select col_is_null('public', 'complexes', 'floor_area_ratio', '용적률 null 허용');
select col_is_null('public', 'complexes', 'building_coverage_ratio', '건폐율 null 허용');
select col_type_is('public', 'complexes', 'ratio_checked_at', 'timestamp with time zone', '확인 시각');

-- ---------------------------------------------------------------------------
-- E7-02 권한: 새 컬럼은 기존 컬럼과 같은 공개 읽기, 함수는 service_role 전용
-- ---------------------------------------------------------------------------
select ok(has_column_privilege('anon', 'public.complexes', 'floor_area_ratio', 'select'), 'anon 읽기(기존 컬럼과 같음)');
select ok(has_column_privilege('authenticated', 'public.complexes', 'building_coverage_ratio', 'select'), 'authenticated 읽기');
select ok(not has_column_privilege('authenticated', 'public.complexes', 'floor_area_ratio', 'update'), 'authenticated 쓰기 불가');
select ok(not has_function_privilege('anon', 'public.ratio_targets(date, integer)', 'execute'), 'anon 은 대상 함수 불가');
select ok(not has_function_privilege('authenticated', 'public.save_ratios(jsonb)', 'execute'), 'authenticated 는 저장 불가');
select ok(not has_function_privilege('authenticated', 'public.record_ratio_errors(integer[], date)', 'execute'), 'authenticated 는 오류 기록 불가');
select ok(has_function_privilege('service_role', 'public.ratio_targets(date, integer)', 'execute'), 'service_role 대상');
select ok(has_function_privilege('service_role', 'public.save_ratios(jsonb)', 'execute'), 'service_role 저장');
select ok(has_function_privilege('service_role', 'public.record_ratio_errors(integer[], date)', 'execute'), 'service_role 오류 기록');

-- ---------------------------------------------------------------------------
-- 준비: 단지 3개
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun) values
  ('R-1', '하나', '11710', '10100', '19', 19, 0),
  ('R-2', '둘', '11710', '10100', '20', 20, 0),
  ('R-3', '셋', '11710', '10100', '21', 21, 0);
create temp table ids as
select (select id from public.complexes where apt_seq = 'R-1') as c1,
       (select id from public.complexes where apt_seq = 'R-2') as c2,
       (select id from public.complexes where apt_seq = 'R-3') as c3;
-- 테스트 대상 3곳만 보이게(다른 단지가 있어도 결과가 같도록) 나머지는 확인함 처리
update public.complexes set floor_area_ratio_source = 'no_value', building_coverage_ratio_source = 'no_value', ratio_checked_at = now(),
  ledger_households_source = 'no_value', ledger_parking_source = 'no_value', ledger_counts_checked_at = now()
where apt_seq not in ('R-1', 'R-2', 'R-3');

select is((public.ratio_targets('2026-12-03', 10)->>'pending')::int, 3, '조회 전 3곳');
select is(jsonb_array_length(public.ratio_targets('2026-12-03', 2)->'targets'), 2, 'limit 만큼만');
select is(
  public.ratio_targets('2026-12-03', 1)->'targets'->0,
  (select jsonb_build_object('id', c1, 'sigungu_code', '11710', 'umd_code', '10100', 'jibun', '19', 'bonbun', 19, 'bubun', 0,
     'ratio_done', false, 'shared_lot', false) from ids),
  'id 순 + 주소');

-- ---------------------------------------------------------------------------
-- 저장: 원값 그대로, 확인한 단지는 다시 대상이 아님(E7-04)
-- ---------------------------------------------------------------------------
select is(
  (select public.save_ratios(jsonb_build_array(
     jsonb_build_object('id', c1, 'far', '245.37', 'bcr', '18.9', 'far_source', 'recap', 'bcr_source', 'recap', 'hh', 732, 'pk', 1222, 'hh_source', 'recap', 'pk_source', 'recap'),
     jsonb_build_object('id', c2, 'far', null, 'bcr', null, 'far_source', 'block_jibun', 'bcr_source', 'block_jibun', 'hh', null, 'pk', null, 'hh_source', 'block_jibun', 'pk_source', 'block_jibun'))) from ids),
  2, '2곳 저장');
select is((select floor_area_ratio::text from public.complexes where id = (select c1 from ids)), '245.37', '원값 그대로(V-01)');
select is((select building_coverage_ratio_source from public.complexes where id = (select c2 from ids)), 'block_jibun', '미확인 사유 저장');
select is(
  (select public.save_ratios(jsonb_build_array(
     jsonb_build_object('id', c1, 'far', '300', 'bcr', '20', 'far_source', 'title', 'bcr_source', 'title', 'hh', 1, 'pk', 1, 'hh_source', 'title', 'pk_source', 'title'))) from ids),
  0, '확인한 단지는 덮어쓰지 않음');
select is((public.ratio_targets('2026-12-03', 10)->>'pending')::int, 1, '남은 1곳');

-- 값과 출처가 어긋나면 막힘
select throws_ok(
  $$update public.complexes set floor_area_ratio = 200 where apt_seq = 'R-2'$$,
  '23514', null, '값이 있으면 출처는 recap/title');
select throws_ok(
  $$update public.complexes set floor_area_ratio = 1500.01, floor_area_ratio_source = 'recap' where apt_seq = 'R-2'$$,
  '23514', null, '범위 밖 값은 저장 불가');

-- ---------------------------------------------------------------------------
-- 호출 오류(E7-05): 확인함으로 기록하지 않고, 같은 날은 다시 부르지 않음, 서로 다른 날 3번째면 error
-- ---------------------------------------------------------------------------
select is((select public.record_ratio_errors(array[c3], '2026-12-03') from ids), 0, '첫 오류 → 확인함 아님');
select is(jsonb_array_length(public.ratio_targets('2026-12-03', 10)->'targets'), 0, '오늘 오류 난 단지는 오늘 대상 아님');
select is((public.ratio_targets('2026-12-03', 10)->>'pending')::int, 0, '오류가 한 번이라도 있으면 pending(전체 수집 완료 판단)에서 빠짐');
select is((select public.record_ratio_errors(array[c3], '2026-12-03') from ids), 0, '같은 날 두 번째 오류는 세지 않음');
select is((select public.record_ratio_errors(array[c3], '2026-12-04') || '/' || public.record_ratio_errors(array[c3], '2026-12-05') from ids),
  '0/1', '서로 다른 날 3번째 오류 → error 로 확인함');
select is(
  (select floor_area_ratio_source || '/' || building_coverage_ratio_source || '/' || (ratio_checked_at is not null)::text
   from public.complexes where id = (select c3 from ids)),
  'error/error/true', '사유 error + 확인 시각');

select * from finish();
rollback;

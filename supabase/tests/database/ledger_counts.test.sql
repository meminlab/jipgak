-- 세대수·주차 빈칸 채우기(건축물대장) 테스트 (BANB-123). 실행: npm run db:test (로컬 Supabase 필요)
begin;
create extension if not exists pgtap with schema extensions;

select plan(29);

-- ---------------------------------------------------------------------------
-- 컬럼·권한: K-apt 칸과 분리된 대장 칸, 공개 읽기·쓰기 불가
-- ---------------------------------------------------------------------------
select col_type_is('public', 'complexes', 'ledger_households', 'integer', '대장 세대수 integer');
select col_type_is('public', 'complexes', 'ledger_parking_spaces', 'integer', '대장 주차 integer');
select col_type_is('public', 'complexes', 'ledger_counts_checked_at', 'timestamp with time zone', '대장 세대수 확인 시각');
select ok(has_column_privilege('anon', 'public.complexes', 'ledger_households', 'select'), 'anon 읽기(기존 컬럼과 같음)');
select ok(not has_column_privilege('authenticated', 'public.complexes', 'ledger_households', 'update'), 'authenticated 쓰기 불가');

-- ---------------------------------------------------------------------------
-- 준비: 단지 5개. L-4·L-5 는 같은 지번(shared_lot). L-3 은 용적률만 확인한 단지(배포 전 수집분 = 세대수 재확인 대상)
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun, match_status) values
  ('L-1', '하나', '11710', '10100', '19', 19, 0, 'unmatched'),
  ('L-2', '둘', '11710', '10100', '20', 20, 0, 'unmatched'),
  ('L-3', '셋', '11710', '10100', '21', 21, 0, 'unmatched'),
  ('L-4', '넷', '11710', '10100', '22-1', 22, 1, 'unmatched'),
  ('L-5', '다섯', '11710', '10100', '22-1', 22, 1, 'unmatched');
create temp table ids as
select (select id from public.complexes where apt_seq = 'L-1') as c1,
       (select id from public.complexes where apt_seq = 'L-2') as c2,
       (select id from public.complexes where apt_seq = 'L-3') as c3,
       (select id from public.complexes where apt_seq = 'L-4') as c4;
update public.complexes set floor_area_ratio_source = 'no_value', building_coverage_ratio_source = 'no_value', ratio_checked_at = now(),
  ledger_households_source = 'no_value', ledger_parking_source = 'no_value', ledger_counts_checked_at = now()
where apt_seq not like 'L-%';
update public.complexes set floor_area_ratio = 245, building_coverage_ratio = 18, floor_area_ratio_source = 'recap',
  building_coverage_ratio_source = 'recap', ratio_checked_at = now() - interval '1 day'
where apt_seq = 'L-3';

select is((public.ratio_targets('2026-12-05', 10)->>'pending')::int, 5, '세대수 조회 전 5곳(용적률 확인한 L-3 포함)');
select is(
  (select string_agg(t->>'ratio_done', ',' order by (t->>'id')::int) from jsonb_array_elements(public.ratio_targets('2026-12-05', 10)->'targets') t),
  'false,false,true,false,false', 'ratio_done: 용적률 확인한 단지 표시');
select is(
  (select string_agg(t->>'shared_lot', ',' order by (t->>'id')::int) from jsonb_array_elements(public.ratio_targets('2026-12-05', 10)->'targets') t),
  'false,false,false,true,true', 'shared_lot: 같은 지번(법정동·본번·부번) 단지');

-- ---------------------------------------------------------------------------
-- 저장
-- ---------------------------------------------------------------------------
select is(
  (select public.save_ratios(jsonb_build_array(
     jsonb_build_object('id', c1, 'far', '200', 'bcr', '20', 'far_source', 'recap', 'bcr_source', 'recap',
                        'hh', 90, 'pk', 38, 'hh_source', 'recap', 'pk_source', 'recap'),
     jsonb_build_object('id', c2, 'far', '210', 'bcr', '21', 'far_source', 'title', 'bcr_source', 'title',
                        'hh', 150, 'pk', null, 'hh_source', 'title', 'pk_source', 'no_value'),
     -- 용적률 확인한 단지: 세대수만 보냄
     jsonb_build_object('id', c3, 'hh', 300, 'pk', 280, 'hh_source', 'recap', 'pk_source', 'recap'))) from ids),
  3, '3곳 저장');
select is((select ledger_households || '/' || ledger_parking_spaces from public.complexes where apt_seq = 'L-1'), '90/38', '대장 값 저장');
select is((select households from public.complexes where apt_seq = 'L-1'), null, 'K-apt 칸은 건드리지 않음');
select is((select coalesce(ledger_parking_spaces::text, 'null') || '/' || ledger_parking_source from public.complexes where apt_seq = 'L-2'),
  'null/no_value', '주차만 미확인(항목마다 따로)');
select is((select floor_area_ratio::text || '/' || floor_area_ratio_source || '/' || ledger_households from public.complexes where apt_seq = 'L-3'),
  '245/recap/300', '재확인: 용적률은 그대로, 세대수만 저장');
select is(
  (select public.save_ratios(jsonb_build_array(
     jsonb_build_object('id', c3, 'far', '999', 'bcr', '99', 'far_source', 'title', 'bcr_source', 'title',
                        'hh', 1, 'pk', 1, 'hh_source', 'title', 'pk_source', 'title'))) from ids),
  0, '확인한 단지는 덮어쓰지 않음');
-- 옛 함수가 보낸 행(세대수 키 없음): 용적률만 저장되고 세대수는 조회 전으로 남음
select is(
  (select public.save_ratios(jsonb_build_array(
     jsonb_build_object('id', c4, 'far', '180', 'bcr', '17', 'far_source', 'recap', 'bcr_source', 'recap'))) from ids),
  1, '세대수 키 없는 행도 저장');
select is((select (ratio_checked_at is not null)::text || '/' || (ledger_counts_checked_at is null)::text from public.complexes where apt_seq = 'L-4'),
  'true/true', '용적률만 확인 → 세대수는 다시 대상');
-- 용적률 조회 전인데 세대수만 온 행은 저장하지 않음(제약 보호)
select is(
  (select public.save_ratios(jsonb_build_array(
     jsonb_build_object('id', (select id from public.complexes where apt_seq = 'L-5'), 'hh', null, 'pk', null, 'hh_source', 'shared_lot', 'pk_source', 'shared_lot')))),
  0, '용적률 조회 전 + 세대수만 → 저장 안 함');
select is((public.ratio_targets('2026-12-05', 10)->>'pending')::int, 2, '남은 2곳(L-4 재확인, L-5)');

-- ---------------------------------------------------------------------------
-- 제약
-- ---------------------------------------------------------------------------
select throws_ok($$update public.complexes set ledger_households = 10 where apt_seq = 'L-4'$$,
  '23514', null, '값이 있으면 출처는 recap/title');
select throws_ok($$update public.complexes set ledger_households = 0, ledger_households_source = 'recap' where apt_seq = 'L-1'$$,
  '23514', null, '0 은 저장 불가(미확인)');
select throws_ok($$update public.complexes set ledger_households_source = 'hoCnt' where apt_seq = 'L-1'$$,
  '23514', null, '모르는 사유 불가');

-- ---------------------------------------------------------------------------
-- K-apt 동기화 뒤에도 대장 값 유지: match_complexes 가 미연결 단지의 K-apt 칸을 null 로 써도 대장 칸은 그대로
-- ---------------------------------------------------------------------------
update public.complexes set households = 999, parking_spaces = 999 where apt_seq = 'L-1'; -- 옛 K-apt 값이 남은 상태 흉내
select lives_ok($$select public.match_complexes(true)$$, 'K-apt 매칭 갱신(match_complexes) 실행');
select is((select coalesce(households::text, 'null') || '/' || ledger_households || '/' || ledger_parking_spaces from public.complexes where apt_seq = 'L-1'),
  'null/90/38', 'K-apt 갱신 뒤에도 대장 값 유지');

-- K-08: 미연결이던 단지가 K-apt 와 연결되면 K-apt 칸이 채워지고(합친 값 = K-apt), 대장 칸은 지워지지 않음
select public.upsert_kapt_list('11710', '[{"kapt_code":"LK1","name":"하나","umd_code":"10100","umd_name":"잠실동"}]'::jsonb);
select public.upsert_kapt_info('[{"kapt_code":"LK1","is_san":false,"bonbun":19,"bubun":0,"households":95,"parking_spaces":40}]'::jsonb);
select public.match_complexes(true);
select is((select match_status || '/' || households || '/' || parking_spaces || '/' || ledger_households || '/' || ledger_parking_spaces
           from public.complexes where apt_seq = 'L-1'),
  'matched_jibun/95/40/90/38', 'K-apt 연결 뒤: K-apt 칸 채워짐, 대장 칸 그대로(K-08)');

-- ---------------------------------------------------------------------------
-- 호출 오류: 재확인 단지(L-4)는 3번째에 세대수만 error, 용적률은 그대로
-- ---------------------------------------------------------------------------
select is((select public.record_ratio_errors(array[c4], '2026-12-05') || '/' || public.record_ratio_errors(array[c4], '2026-12-06')
                  || '/' || public.record_ratio_errors(array[c4], '2026-12-07') from ids), '0/0/1', '서로 다른 날 3번째 → error');
select is((select floor_area_ratio_source || '/' || ledger_households_source || '/' || (ledger_counts_checked_at is not null)::text
           from public.complexes where apt_seq = 'L-4'), 'recap/error/true', '용적률은 그대로, 세대수·주차 error 로 확인함');
-- 조회 전 단지(L-5)는 3번째에 둘 다 error
select is((select public.record_ratio_errors(array[id], '2026-12-05') || '/' || public.record_ratio_errors(array[id], '2026-12-06')
                  || '/' || public.record_ratio_errors(array[id], '2026-12-07') from public.complexes where apt_seq = 'L-5'), '0/0/1', '조회 전 단지 3번째 → error');
select is((select floor_area_ratio_source || '/' || ledger_parking_source from public.complexes where apt_seq = 'L-5'), 'error/error', '용적률·세대수 모두 error');
select is((public.ratio_targets('2026-12-08', 10)->>'pending')::int, 0, '모두 확인함');

select * from finish();
rollback;

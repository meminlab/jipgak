-- 공급면적 지연 수집 함수 테스트 (BANB-69). 실행: npm run db:test (로컬 Supabase 필요)
begin;
create extension if not exists pgtap with schema extensions;

select plan(21);

-- ---------------------------------------------------------------------------
-- 권한: service_role 전용
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.claim_supply_area_target(integer)', 'execute'), 'anon 은 claim 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.claim_supply_area_target(integer)', 'execute'), 'authenticated 는 claim 실행 불가');
select ok(not has_function_privilege('anon', 'public.save_supply_areas(integer, jsonb)', 'execute'), 'anon 은 save 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.save_supply_areas(integer, jsonb)', 'execute'), 'authenticated 는 save 실행 불가');
select ok(has_function_privilege('service_role', 'public.claim_supply_area_target(integer)', 'execute'), 'service_role 은 claim 실행 가능');
select ok(has_function_privilege('service_role', 'public.save_supply_areas(integer, jsonb)', 'execute'), 'service_role 은 save 실행 가능');

-- ---------------------------------------------------------------------------
-- 준비: 단지 2개(일반 지번 / 블록 지번)
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, jibun, bonbun, bubun) values
  ('S-1', '샘플', '11710', '10100', '19', 19, 0),
  ('S-B', '블록', '11710', '10100', '가-1', 0, 0);
insert into public.area_types (complex_id, exclusive_area)
select c.id, a from public.complexes c cross join (values (59.96), (84.80), (119.93)) v(a) where c.apt_seq = 'S-1';
insert into public.area_types (complex_id, exclusive_area) select id, 84.9 from public.complexes where apt_seq = 'S-B';

create temp table ids as
select (select id from public.complexes where apt_seq = 'S-1') as c1,
       (select id from public.complexes where apt_seq = 'S-B') as cb;

-- ---------------------------------------------------------------------------
-- claim
-- ---------------------------------------------------------------------------
select is(public.claim_supply_area_target(-1)->>'status', 'no_complex', '없는 단지');

select is(public.claim_supply_area_target((select c1 from ids))->>'status', 'claimed', '미조회 평형이 있으면 claimed');
select is(public.claim_supply_area_target((select c1 from ids))->>'status', 'busy', '3분 안 재호출 → busy(중복 API 호출 방지)');

update public.area_types set supply_area_checked_at = now() - interval '4 minutes'
where complex_id = (select c1 from ids);
select is(
  (select public.claim_supply_area_target(c1)->'complex' from ids),
  (select jsonb_build_object('id', c1, 'sigungu_code', '11710', 'umd_code', '10100', 'jibun', '19', 'bonbun', 19, 'bubun', 0) from ids),
  '잠금이 3분 지나면 다시 claimed + 주소');
update public.area_types set supply_area_checked_at = now() - interval '4 minutes'
where complex_id = (select c1 from ids);
select is(
  (select jsonb_array_length(public.claim_supply_area_target(c1)->'areas') from ids),
  3, '미조회 평형 3개를 돌려준다');

-- ---------------------------------------------------------------------------
-- save
-- ---------------------------------------------------------------------------
select is(
  (select public.save_supply_areas(c1, jsonb_build_array(
     jsonb_build_object('id', (select id from public.area_types where complex_id = c1 and exclusive_area = 59.96), 'supply_cm2', 8475),
     jsonb_build_object('id', (select id from public.area_types where complex_id = c1 and exclusive_area = 84.80), 'supply_cm2', 11152),
     jsonb_build_object('id', (select id from public.area_types where complex_id = c1 and exclusive_area = 119.93), 'supply_cm2', null)))
   from ids),
  3, '3개 저장');
select is((select supply_area from public.area_types where complex_id = (select c1 from ids) and exclusive_area = 84.80), 111.52::numeric,
  '공급 111.52㎡');
select is((select supply_area_source from public.area_types where complex_id = (select c1 from ids) and exclusive_area = 84.80), 'ledger',
  '출처 ledger');
select is((select row(supply_area, supply_area_source)::text from public.area_types
           where complex_id = (select c1 from ids) and exclusive_area = 119.93), row(null::numeric, 'not_found')::text,
  '못 찾은 평형 → not_found, 값 없음(직접 입력 유도)');
select ok((select bool_and(supply_area_checked_at is not null) from public.area_types where complex_id = (select c1 from ids)),
  '조회 시각 기록');

select is(public.claim_supply_area_target((select c1 from ids))->>'status', 'done', '모두 조회됨 → done(두 번째 열기부터 API 호출 없음, QA D-07)');

select is(
  (select public.save_supply_areas(c1, jsonb_build_array(
     jsonb_build_object('id', (select id from public.area_types where complex_id = c1 and exclusive_area = 84.80), 'supply_cm2', 99999)))
   from ids),
  0, '이미 정해진 값은 덮어쓰지 않음');
select is(
  (select public.save_supply_areas(cb, jsonb_build_array(
     jsonb_build_object('id', (select id from public.area_types where complex_id = c1 and exclusive_area = 59.96), 'supply_cm2', 1)))
   from ids),
  0, '다른 단지의 평형 id 는 고치지 않음');

-- 블록 지번 단지: 함수는 주소를 그대로 돌려주고(본번 0), Edge Function 이 조회 없이 not_found 로 저장한다
select is((select (public.claim_supply_area_target(cb)->'complex'->>'bonbun')::int from ids), 0, '블록 지번: 본번 0');
select is(
  (select public.save_supply_areas(cb, jsonb_build_array(
     jsonb_build_object('id', (select id from public.area_types where complex_id = cb), 'supply_cm2', null)))
   from ids),
  1, 'D-19 블록 지번 → not_found 저장(오류 없음)');

select * from finish();
rollback;

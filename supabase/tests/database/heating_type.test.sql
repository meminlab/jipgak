-- 난방 방식 수집 테스트 (BANB-94, QA D-01~D-04). 실행: npm run db:test (로컬 Supabase 필요)
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

-- ---------------------------------------------------------------------------
-- D-01 컬럼 / D-02 권한(기존 컬럼과 같은 노출 범위)
-- ---------------------------------------------------------------------------
select has_column('public', 'kapt_complexes', 'heating_type', 'kapt_complexes.heating_type 있음');
select col_type_is('public', 'kapt_complexes', 'heating_type', 'text', 'kapt_complexes.heating_type text');
select col_is_null('public', 'kapt_complexes', 'heating_type', 'kapt_complexes.heating_type null 허용');
select has_column('public', 'complexes', 'heating_type', 'complexes.heating_type 있음');
select col_type_is('public', 'complexes', 'heating_type', 'text', 'complexes.heating_type text');
select col_is_null('public', 'complexes', 'heating_type', 'complexes.heating_type null 허용');

select is(has_column_privilege('anon', 'public.complexes', 'heating_type', 'select'),
          has_column_privilege('anon', 'public.complexes', 'hallway_type', 'select'),
  'anon 의 complexes.heating_type 읽기 권한 = 복도유형과 같음');
select ok(not has_table_privilege('anon', 'public.kapt_complexes', 'select'), 'kapt_complexes 는 여전히 anon 비공개');
select ok(not has_function_privilege('anon', 'public.save_kapt_heating(jsonb)', 'execute'), 'anon 은 save_kapt_heating 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.save_kapt_heating(jsonb)', 'execute'), 'authenticated 는 save_kapt_heating 실행 불가');
select ok(has_function_privilege('service_role', 'public.save_kapt_heating(jsonb)', 'execute'), 'service_role 은 save_kapt_heating 실행 가능');
select ok((select 'enable_nestloop=off' = any(proconfig) from pg_proc where oid = 'public.match_complexes(boolean, integer)'::regprocedure),
  'match_complexes 다시 만들어도 중첩 루프 끔 유지');

-- ---------------------------------------------------------------------------
-- D-03 동기화 저장: 앞뒤 공백만 정리, 빈 값 null
-- ---------------------------------------------------------------------------
select public.upsert_kapt_list('11680', '[
  {"kapt_code":"H1","name":"난방하나","umd_code":"10600","umd_name":"대치동"},
  {"kapt_code":"H2","name":"난방둘","umd_code":"10600","umd_name":"대치동"},
  {"kapt_code":"H3","name":"난방셋","umd_code":"10600","umd_name":"대치동"}
]'::jsonb);

select is(public.upsert_kapt_info('[
  {"kapt_code":"H1","is_san":false,"bonbun":901,"bubun":0,"heating_type":"지역난방"},
  {"kapt_code":"H2","is_san":false,"bonbun":902,"bubun":0,"heating_type":" 개별난방 "},
  {"kapt_code":"H3","is_san":false,"bonbun":903,"bubun":0,"heating_type":""}
]'::jsonb), 3, 'upsert_kapt_info 3건');
select is(
  (select string_agg(kapt_code || '=' || coalesce(heating_type, 'null'), ',' order by kapt_code) from public.kapt_complexes where kapt_code like 'H_'),
  'H1=지역난방,H2=개별난방,H3=null',
  '앞뒤 공백 정리, 빈 값 null');

-- ---------------------------------------------------------------------------
-- D-04 kapt_complexes → complexes (복도유형과 같은 경로)
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, umd_name, jibun, bonbun, bubun)
values ('HT1', '난방하나', '11680', '10600', '대치동', '901', 901, 0),
       ('HT3', '난방셋',   '11680', '10600', '대치동', '903', 903, 0);
select public.match_complexes(true);
select is((select heating_type from public.complexes where apt_seq = 'HT1'), '지역난방', 'match_complexes 가 난방 복사');
select is((select heating_type from public.complexes where apt_seq = 'HT3'), null, '난방 없는 단지는 null');

-- ---------------------------------------------------------------------------
-- 재조회(기본정보만): heating_type 만 바꾸고 info_synced_at 은 그대로
-- ---------------------------------------------------------------------------
update public.kapt_complexes set info_synced_at = '2026-12-02T00:00:00Z' where kapt_code = 'H3';
select is(public.save_kapt_heating('[
  {"kapt_code":"H3","heating_type":" 중앙난방 "},
  {"kapt_code":"H1","heating_type":"지역난방"},
  {"kapt_code":"없는코드","heating_type":"지역난방"}
]'::jsonb), 1, 'save_kapt_heating: 바뀐 행만 센다(H1 같은 값·없는 코드 제외)');
select is((select row(heating_type, info_synced_at)::text from public.kapt_complexes where kapt_code = 'H3'),
  row('중앙난방', timestamptz '2026-12-02T00:00:00Z')::text, '앞뒤 공백 정리, info_synced_at 그대로');
select is((public.match_complexes(true) ->> 'changed')::int, 1, '재조회로 바뀐 단지만 다시 복사');
select is((select heating_type from public.complexes where apt_seq = 'HT3'), '중앙난방', '재조회 값이 complexes 에 반영');

select * from finish();
rollback;

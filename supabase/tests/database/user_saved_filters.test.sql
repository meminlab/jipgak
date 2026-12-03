-- 저장한 지도 필터 테스트 (BANB-89, QA tc-map-filter-v2 S2-S [DB] · S2-X). 실행: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;

select plan(34);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'b@test.local');

-- ---------------------------------------------------------------------------
-- X-10 스키마·권한
-- ---------------------------------------------------------------------------
select has_table('public', 'user_saved_filters', 'user_saved_filters 테이블');
select columns_are('public', 'user_saved_filters',
  array['id', 'user_id', 'name', 'filter', 'created_at', 'updated_at'], '컬럼은 명세 S2 그대로');
select col_type_is('public', 'user_saved_filters', 'filter', 'jsonb', 'filter 는 jsonb');
select is((select relrowsecurity from pg_class where oid = 'public.user_saved_filters'::regclass), true, 'RLS 켜짐');
select policies_are('public', 'user_saved_filters',
  array['own rows select', 'own rows insert', 'own rows update', 'own rows delete'], '정책 4종');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'user_saved_filters' and grantee = 'anon'),
  0, 'anon 권한 없음');

-- ---------------------------------------------------------------------------
-- X-07 anon
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from public.user_saved_filters$$, '42501', null, 'X-07 anon select 불가');
select throws_ok($$insert into public.user_saved_filters (user_id, name, filter)
                   values ('11111111-1111-1111-1111-111111111111', 'x', '{}')$$, '42501', null, 'X-07 anon insert 불가');
select throws_ok($$update public.user_saved_filters set name = 'x'$$, '42501', null, 'X-07 anon update 불가');
select throws_ok($$delete from public.user_saved_filters$$, '42501', null, 'X-07 anon delete 불가');

-- ---------------------------------------------------------------------------
-- 사용자 A: 이름 규칙·중복·상한
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

select lives_ok($$insert into public.user_saved_filters (name, filter) values ('가', '{"priceMax":"budget"}')$$,
  'S-02 이름 1자(user_id 기본값 = auth.uid())');
select lives_ok($$insert into public.user_saved_filters (name, filter) values (repeat('가', 20), '{}')$$,
  'S-02·S-05 한글 20자');
select lives_ok($$insert into public.user_saved_filters (name, filter) values ('😀' || repeat('a', 19), '{}')$$,
  'S-05 이모지 포함 20자(char_length = 코드 포인트)');
select throws_ok($$insert into public.user_saved_filters (name, filter) values ('', '{}')$$,
  '23514', null, 'S-03 0자 거절');
select throws_ok($$insert into public.user_saved_filters (name, filter) values (repeat('a', 21), '{}')$$,
  '23514', null, 'S-03 21자 거절');
select throws_ok($$insert into public.user_saved_filters (name, filter) values ('   ', '{}')$$,
  '23514', null, 'S-04 공백만 거절');
select throws_ok($$insert into public.user_saved_filters (name, filter) values (' 강남 ', '{}')$$,
  '23514', null, 'S-04 앞뒤 공백은 DB가 거절(화면이 잘라서 저장)');
select throws_ok($$insert into public.user_saved_filters (name, filter) values ('배열', '[]')$$,
  '23514', null, 'filter 는 객체만');
select throws_ok($$insert into public.user_saved_filters (name, filter) values ('가', '{}')$$,
  '23505', null, 'S-07 같은 사용자 같은 이름 거절');
select is((select filter->>'priceMax' from public.user_saved_filters where name = '가'), 'budget',
  'B-01 "내 예산까지"는 금액이 아니라 budget 으로 저장');

-- 20개까지 채움(지금 3개)
insert into public.user_saved_filters (name, filter) select 'n' || g, '{}' from generate_series(4, 20) g;
select is((select count(*)::int from public.user_saved_filters), 20, 'A 20개');
select throws_like($$insert into public.user_saved_filters (name, filter) values ('21번째', '{}')$$,
  '%user_saved_filters_limit%', 'S-09 21번째 거절');
select lives_ok($$update public.user_saved_filters set filter = '{"minParking":1.2}' where name = 'n20'$$,
  'S-10 20개 상태에서 같은 이름 덮어쓰기(update) 가능');
select lives_ok($$delete from public.user_saved_filters where name = 'n20'$$, 'S-10 1개 삭제');
select lives_ok($$insert into public.user_saved_filters (name, filter) values ('새것', '{}')$$,
  'S-10 삭제 후 새로 저장 가능');

-- X-05 · X-06
select throws_ok($$insert into public.user_saved_filters (user_id, name, filter)
                   values ('22222222-2222-2222-2222-222222222222', 'B행', '{}')$$,
  '42501', null, 'X-05 다른 사용자 user_id 로 insert 불가');
select throws_ok($$update public.user_saved_filters set user_id = '22222222-2222-2222-2222-222222222222'
                    where name = '가'$$,
  '42501', null, 'X-06 자기 행 user_id 를 B로 바꾸기 불가');

-- ---------------------------------------------------------------------------
-- 사용자 B: A의 행을 읽지도 쓰지도 못함, A의 개수·이름과 무관
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims',
  '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);

select is((select count(*)::int from public.user_saved_filters), 0, 'X-01·X-02 B에게 A 행 안 보임');
update public.user_saved_filters set name = 'B가 바꿈', filter = '{}';
delete from public.user_saved_filters;
select lives_ok($$insert into public.user_saved_filters (name, filter) values ('가', '{}')$$,
  'S-08·X-08 A가 20개여도, 같은 이름이어도 B는 저장 가능');

-- ---------------------------------------------------------------------------
-- 검증(postgres)
-- ---------------------------------------------------------------------------
reset role;
select is((select count(*)::int from public.user_saved_filters
            where user_id = '11111111-1111-1111-1111-111111111111'), 20, 'X-04 B delete 후에도 A 20개 그대로');
select is((select count(*)::int from public.user_saved_filters
            where user_id = '11111111-1111-1111-1111-111111111111' and name = 'B가 바꿈'), 0,
  'X-03 B update 가 A 행에 영향 없음');
select ok((select updated_at >= created_at from public.user_saved_filters where name = 'n19'
            and user_id = '11111111-1111-1111-1111-111111111111'), 'updated_at 트리거');

-- 상한 트리거는 service_role(RLS 우회)에서도 동작
select throws_like($$insert into public.user_saved_filters (user_id, name, filter)
                     values ('11111111-1111-1111-1111-111111111111', '우회', '{}')$$,
  '%user_saved_filters_limit%', '상한은 RLS 우회 경로에서도 막힘');

-- X-09 계정 삭제 시 함께 삭제
delete from auth.users where id = '11111111-1111-1111-1111-111111111111';
select is((select count(*)::int from public.user_saved_filters
            where user_id = '11111111-1111-1111-1111-111111111111'), 0, 'X-09 계정 삭제 시 저장 필터도 삭제(cascade)');

select * from finish();
rollback;

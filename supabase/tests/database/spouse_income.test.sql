-- 부부합산 소득 컬럼 테스트 (BANB-147, QA tc-my-funds-v2 I-10·I-11). 실행: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'b@test.local');

select has_column('public', 'user_profile', 'spouse_income', 'spouse_income 컬럼');
select col_type_is('public', 'user_profile', 'spouse_income', 'integer', 'spouse_income integer');
select col_is_null('public', 'user_profile', 'spouse_income', 'spouse_income null 허용');
select col_not_null('public', 'user_profile', 'include_spouse_income', 'include_spouse_income not null');
select col_default_is('public', 'user_profile', 'include_spouse_income', 'true', 'include_spouse_income 기본 true');

-- I-11 기존 행(마이그레이션 전에 넣은 것처럼 새 컬럼을 주지 않음): 기본값 + annual_income 그대로
insert into public.user_profile (user_id, annual_income) values ('11111111-1111-1111-1111-111111111111', 10000);
select results_eq(
  $$select annual_income, spouse_income, include_spouse_income from public.user_profile
     where user_id = '11111111-1111-1111-1111-111111111111'$$,
  $$values (10000, null::integer, true)$$,
  'I-11 기존 행: 본인 10,000 그대로 · 배우자 null · 합산 true(이관 없음)');

-- I-10 값 검사
select throws_ok(
  $$update public.user_profile set spouse_income = -1 where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '23514', null, 'I-10 spouse_income −1 거부');
select lives_ok(
  $$update public.user_profile set spouse_income = 0 where user_id = '11111111-1111-1111-1111-111111111111'$$,
  'I-10 spouse_income 0 허용');
select throws_ok(
  $$update public.user_profile set spouse_income = '1.5' where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '22P02', null, 'I-10 spouse_income 소수 거부');
select lives_ok(
  $$update public.user_profile set spouse_income = null where user_id = '11111111-1111-1111-1111-111111111111'$$,
  'I-10 spouse_income null 허용');
select throws_ok(
  $$update public.user_profile set include_spouse_income = null where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '23502', null, 'include_spouse_income null 거부');

-- RLS: 다른 사용자는 배우자 소득도 못 봄(기존 user_profile 정책 그대로)
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.user_profile), 0, 'B: A의 소득(본인·배우자) 안 보임');

select * from finish();
rollback;

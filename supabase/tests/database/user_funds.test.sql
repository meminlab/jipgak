-- 내 자금 자산·대출 테스트 (BANB-90, QA tc-my-funds-v1 SEC R-01~R-08 · V [DB] · MIG G-06). 실행: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;

select plan(57);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'b@test.local');

-- ---------------------------------------------------------------------------
-- 스키마·권한
-- ---------------------------------------------------------------------------
select has_table('public', 'user_assets', 'user_assets 테이블');
select has_table('public', 'user_loans', 'user_loans 테이블');
select columns_are('public', 'user_assets',
  array['id', 'user_id', 'kind', 'amount', 'use_for_purchase', 'created_at', 'updated_at',
        'home_plan', 'sell_extra_cost', 'sale_before_closing'],
  'R-08 자산 컬럼: 종류·금액·체크 + 보유 주택 계획·매도 비용·매도 시점(BANB-148)만(기관명·계좌·주소·메모 없음)');
select columns_are('public', 'user_loans',
  array['id', 'user_id', 'kind', 'balance', 'credit_limit', 'interest_rate', 'remaining_months', 'repayment',
        'monthly_payment_won', 'repay_before_purchase', 'jeonse_regulated', 'created_at', 'updated_at', 'asset_id'],
  'R-08 대출 컬럼: 종류·금액·금리·기간·상환방식·체크·월 상환액 + 보유 주택 연결(BANB-148)만');
select is((select relrowsecurity from pg_class where oid = 'public.user_assets'::regclass), true, '자산 RLS 켜짐');
select is((select relrowsecurity from pg_class where oid = 'public.user_loans'::regclass), true, '대출 RLS 켜짐');
select policies_are('public', 'user_assets',
  array['own rows select', 'own rows insert', 'own rows update', 'own rows delete'], '자산 정책 4종');
select policies_are('public', 'user_loans',
  array['own rows select', 'own rows insert', 'own rows update', 'own rows delete'], '대출 정책 4종');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name in ('user_assets', 'user_loans') and grantee = 'anon'),
  0, 'anon 권한 없음');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prosecdef
              and (p.prosrc ilike '%user_assets%' or p.prosrc ilike '%user_loans%')),
  0, 'R-07 두 테이블을 읽는 security definer 함수 없음');
select has_column('public', 'user_profile', 'seed_money', 'G-06 옛 seed_money 컬럼 유지');
select has_column('public', 'user_profile', 'existing_annual_debt', 'G-06 옛 existing_annual_debt 컬럼 유지');
select is((select count(*)::int from public.policy_rules where key = 'dsr.existing_loan' and checked_on = '2026-12-03'
            and verified = false and (value ->> 'amortization_years')::int = 5 and value ->> 'overdraft_basis' = 'limit'),
  1, 'dsr.existing_loan: 5년·한도 기준·확인일 2026-12-03·verified=false');

-- ---------------------------------------------------------------------------
-- R-06 anon
-- ---------------------------------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from public.user_assets$$, '42501', null, 'R-06 anon 자산 select 불가');
select throws_ok($$insert into public.user_assets (user_id, kind, amount)
                   values ('11111111-1111-1111-1111-111111111111', 'cash', 1)$$, '42501', null, 'R-06 anon 자산 insert 불가');
select throws_ok($$update public.user_assets set amount = 1$$, '42501', null, 'R-06 anon 자산 update 불가');
select throws_ok($$delete from public.user_assets$$, '42501', null, 'R-06 anon 자산 delete 불가');
select throws_ok($$select * from public.user_loans$$, '42501', null, 'R-06 anon 대출 select 불가');
select throws_ok($$insert into public.user_loans (user_id, kind, balance, interest_rate, remaining_months, repayment)
                   values ('11111111-1111-1111-1111-111111111111', 'credit', 1, 1, 1, 'annuity')$$,
  '42501', null, 'R-06 anon 대출 insert 불가');
select throws_ok($$update public.user_loans set balance = 1$$, '42501', null, 'R-06 anon 대출 update 불가');
select throws_ok($$delete from public.user_loans$$, '42501', null, 'R-06 anon 대출 delete 불가');

-- ---------------------------------------------------------------------------
-- 사용자 B: 행 하나씩
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into public.user_assets (kind, amount) values ('cash', 7000);
insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 3000, 5.5, 36, 'annuity');

-- ---------------------------------------------------------------------------
-- 사용자 A: 본인 행 CRUD · 검증 · 상한
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

select lives_ok($$insert into public.user_assets (kind, amount) values ('cash', 10000)$$, 'R-01 자산 insert(user_id 기본값 = auth.uid())');
select is((select use_for_purchase from public.user_assets where amount = 10000), true, 'C-09 새 자산 "매수에 사용" 기본 켜짐');
select lives_ok($$update public.user_assets set amount = 11000 where amount = 10000$$, 'R-01 자산 update');
select lives_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment)
                  values ('mortgage', 10000, 4, 360, 'annuity')$$, 'R-01 대출 insert');
select is((select repay_before_purchase from public.user_loans where kind = 'mortgage'), false, 'C-09 새 대출 "매수 전 상환" 기본 꺼짐');

select is((select count(*)::int from public.user_assets), 1, 'R-02 B의 자산은 안 보임');
select is((select count(*)::int from public.user_loans), 1, 'R-02 B의 대출은 안 보임');
update public.user_assets set amount = 1 where user_id = '22222222-2222-2222-2222-222222222222';
delete from public.user_loans where user_id = '22222222-2222-2222-2222-222222222222';
select throws_ok($$insert into public.user_assets (user_id, kind, amount) values ('22222222-2222-2222-2222-222222222222', 'cash', 1)$$,
  '42501', null, 'R-04 user_id = B 로 insert 거부');
select throws_ok($$update public.user_loans set user_id = '22222222-2222-2222-2222-222222222222'$$,
  '42501', null, 'R-05 자기 행 user_id 를 B로 update 거부');

-- V 입력 검증(DB)
select throws_ok($$insert into public.user_assets (kind, amount) values ('cash', -1)$$, '23514', null, 'V-03 자산 음수 거부');
select throws_ok($$insert into public.user_assets (kind, amount) values ('cash', 10000000)$$, '23514', null, '자산 999억 초과 거부');
select throws_ok($$insert into public.user_assets (kind, amount) values ('stock', 1)$$, '23514', null, '자산 종류 5가지만(home 추가, BANB-148)');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 1, 20.01, 1, 'annuity')$$,
  '23514', null, 'V-01 금리 20.01 거부');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 1, 3.555, 1, 'annuity')$$,
  '23514', null, 'V-01 금리 소수 셋째 자리 거부(반올림 저장 안 함)');
select lives_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 1, 20, 600, 'bullet')$$,
  'V-01·V-02 금리 20 · 600개월 허용');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 1, 1, 0, 'annuity')$$,
  '23514', null, 'V-02 남은 기간 0 거부');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 1, 1, 601, 'annuity')$$,
  '23514', null, 'V-02 남은 기간 601 거부');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', -1, 1, 1, 'annuity')$$,
  '23514', null, 'V-03 잔액 음수 거부');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('overdraft', 1, 1, 1, 'annuity')$$,
  '23514', null, 'V-05 마통 한도 없으면 거부');
select throws_ok($$insert into public.user_loans (kind, balance, credit_limit, interest_rate, remaining_months, repayment) values ('overdraft', 6000, 5000, 6, 12, 'annuity')$$,
  '23514', null, 'V-05 마통 사용액 > 한도 거부(Q10 A)');
select lives_ok($$insert into public.user_loans (kind, balance, credit_limit, interest_rate, remaining_months, repayment) values ('overdraft', 5000, 5000, 6, 12, 'annuity')$$,
  'V-05 마통 사용액 = 한도 허용');
select throws_ok($$insert into public.user_loans (kind, balance, credit_limit, interest_rate, remaining_months, repayment) values ('credit', 1, 5000, 6, 12, 'annuity')$$,
  '23514', null, '마통 외 종류는 한도를 두지 않음');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment, jeonse_regulated) values ('credit', 1, 1, 1, 'annuity', true)$$,
  '23514', null, 'D-15 "1주택·수도권·규제지역" 체크는 전세대출만');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment, monthly_payment_won) values ('mortgage', 1, 1, 1, 'annuity', -1)$$,
  '23514', null, 'V-06 직접 입력 월 상환액 음수 거부');

-- 20건 상한(V-04, Q9: DB에서도 막음)
select lives_ok($$insert into public.user_assets (kind, amount) select 'other', g from generate_series(1, 19) g$$, '자산 20건까지 허용');
select is((select count(*)::int from public.user_assets), 20, '자산 20건');
select throws_ok($$insert into public.user_assets (kind, amount) values ('cash', 1)$$, '23514', null, 'V-04 자산 21번째 거부');
select lives_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment)
                  select 'credit', g, 1, 12, 'annuity' from generate_series(1, 17) g$$, '대출 20건까지 허용');
select is((select count(*)::int from public.user_loans), 20, '대출 20건');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 1, 1, 1, 'annuity')$$,
  '23514', null, 'V-04 대출 21번째 거부');
select lives_ok($$delete from public.user_assets where amount = 11000$$, 'R-01 자산 delete');
select lives_ok($$delete from public.user_loans where kind = 'mortgage'$$, 'R-01 대출 delete');

-- ---------------------------------------------------------------------------
-- R-03 B의 데이터는 그대로
-- ---------------------------------------------------------------------------
reset role;
select is((select amount from public.user_assets where user_id = '22222222-2222-2222-2222-222222222222'), 7000, 'R-03 B 자산 변화 없음');
select is((select count(*)::int from public.user_loans where user_id = '22222222-2222-2222-2222-222222222222'), 1, 'R-03 B 대출 변화 없음');
select is((select count(*)::int from public.user_assets where user_id = '22222222-2222-2222-2222-222222222222'), 1, 'B는 자기 상한과 별개');
select is((select count(*)::int from public.user_assets where user_id = '11111111-1111-1111-1111-111111111111'), 19, 'A 자산 19건');

select * from finish();
rollback;

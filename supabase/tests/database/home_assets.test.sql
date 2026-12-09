-- 보유 주택 자산·대출 연결 테스트 (BANB-148, QA tc-my-funds-v2 H-60~H-68·H-83·H-37). 실행: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'b@test.local');

-- ---------------------------------------------------------------------------
-- 스키마
-- ---------------------------------------------------------------------------
select col_is_null('public', 'user_assets', 'home_plan', 'home_plan null 허용(home 이 아니면 null)');
select col_default_is('public', 'user_assets', 'sell_extra_cost', '0', 'sell_extra_cost 기본 0');
select col_default_is('public', 'user_assets', 'sale_before_closing', 'true', 'H-83 sale_before_closing 기본 true');
select col_is_fk('public', 'user_loans', 'asset_id', 'user_loans.asset_id → user_assets FK');
select is((select confdeltype from pg_constraint where conrelid = 'public.user_loans'::regclass and contype = 'f'
            and conkey = array[(select attnum from pg_attribute where attrelid = 'public.user_loans'::regclass and attname = 'asset_id')]),
  'n', 'H-67 자산 삭제 시 on delete set null');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prosecdef
              and (p.prosrc ilike '%user_assets%' or p.prosrc ilike '%user_loans%')),
  0, 'H-68 R-07 두 테이블을 읽는 security definer 함수 없음(트리거도 invoker)');

-- H-37 정책 행
select is((select value from public.policy_rules where key = 'tax.acquisition.second_house' and region_scope = 'regulated'),
  '{"rate_pct": 8}'::jsonb, 'H-37 second_house regulated = 8%');
select is((select value from public.policy_rules where key = 'tax.acquisition.second_house' and region_scope = 'all'),
  '{"use_general": true}'::jsonb, 'H-37 second_house all = 일반세율');
select is((select count(*)::int from public.policy_rules where key = 'tax.acquisition.second_house'
            and verified = false and checked_on = '2026-12-09' and source_url like 'https://www.law.go.kr/%' and note like '%§13의2%'),
  2, 'H-37 출처 지방세법 §13의2 · verified=false · 확인일 2026-12-09');

-- ---------------------------------------------------------------------------
-- 사용자 B: 보유 주택 1채
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
insert into public.user_assets (kind, amount, use_for_purchase, home_plan) values ('home', 50000, true, 'sell');
select set_config('test.b_home', (select id::text from public.user_assets where kind = 'home'), true);

-- ---------------------------------------------------------------------------
-- 사용자 A
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);

-- H-60 home_plan
select throws_ok($$insert into public.user_assets (kind, amount, use_for_purchase) values ('home', 1, true)$$,
  '23514', null, 'H-60 home + home_plan null 거부');
select lives_ok($$insert into public.user_assets (kind, amount, use_for_purchase, home_plan) values ('home', 100000, true, 'sell')$$,
  'H-60 home + sell 허용');
select lives_ok($$insert into public.user_assets (kind, amount, use_for_purchase, home_plan) values ('home', 50000, false, 'keep')$$,
  'H-60 home + keep 허용');
select throws_ok($$insert into public.user_assets (kind, amount, use_for_purchase, home_plan) values ('home', 1, false, 'rent')$$,
  '23514', null, 'H-60 home + rent 거부');
select is((select sale_before_closing from public.user_assets where home_plan = 'sell'), true, 'H-83 새 home 행 기본 잔금 전 매도');

-- H-61 다른 종류에 home 값
select throws_ok($$insert into public.user_assets (kind, amount, home_plan) values ('cash', 1, 'sell')$$,
  '23514', null, 'H-61 cash + home_plan 거부');
select throws_ok($$insert into public.user_assets (kind, amount, sell_extra_cost) values ('cash', 1, 100)$$,
  '23514', null, 'H-61 cash + sell_extra_cost 100 거부');
select throws_ok($$insert into public.user_assets (kind, amount, sale_before_closing) values ('cash', 1, false)$$,
  '23514', null, 'H-83 cash + sale_before_closing false 거부');
select lives_ok($$insert into public.user_assets (kind, amount) values ('cash', 1)$$, '기존 종류는 기본값으로 그대로 저장');

-- H-62 기타 매도 비용
select throws_ok($$insert into public.user_assets (kind, amount, use_for_purchase, home_plan, sell_extra_cost) values ('home', 1, true, 'sell', -1)$$,
  '23514', null, 'H-62 sell_extra_cost −1 거부');

-- H-63 use_for_purchase 는 계획대로만(다른 값은 거부로 일관)
select throws_ok($$insert into public.user_assets (kind, amount, use_for_purchase, home_plan) values ('home', 1, false, 'sell')$$,
  '23514', null, 'H-63 sell + 매수에 사용 false 거부');
select throws_ok($$insert into public.user_assets (kind, amount, use_for_purchase, home_plan) values ('home', 1, true, 'keep')$$,
  '23514', null, 'H-63 keep + 매수에 사용 true 거부');
select lives_ok($$update public.user_assets set sale_before_closing = false, sell_extra_cost = 300 where home_plan = 'keep'$$,
  'H-83 keep + 먼저 사고·매도 비용은 남겨 둘 수 있음(계산에 안 씀)');

-- H-64~H-66 대출 연결
select lives_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment, asset_id)
                  select 'mortgage', 40000, 4, 360, 'annuity', id from public.user_assets where home_plan = 'sell'$$,
  'H-64 내 home 자산에 연결 허용');
select throws_ok($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment, asset_id)
                   select 'credit', 1, 4, 12, 'annuity', id from public.user_assets where kind = 'cash' limit 1$$,
  '23514', null, 'H-65 내 cash 자산 연결 거부');
select throws_ok(format($$insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment, asset_id)
                          values ('credit', 1, 4, 12, 'annuity', %s)$$, current_setting('test.b_home')),
  '23514', null, 'H-66 다른 사용자 home 자산 연결 거부(insert)');
insert into public.user_loans (kind, balance, interest_rate, remaining_months, repayment) values ('credit', 3000, 5, 36, 'annuity');
select throws_ok(format($$update public.user_loans set asset_id = %s where kind = 'credit'$$, current_setting('test.b_home')),
  '23514', null, 'H-66 다른 사용자 home 자산 연결 거부(update)');
select lives_ok($$update public.user_loans set asset_id = (select id from public.user_assets where home_plan = 'keep') where kind = 'credit'$$,
  '어떤 대출 종류든 내 home 에 연결 가능(마통·신용 포함)');
select is((select count(*)::int from public.user_loans where asset_id is not null), 2, '연결 2건');

-- home → 다른 종류로 바꾸면 연결이 끊김(대출은 남음)
update public.user_assets set kind = 'other', home_plan = null, use_for_purchase = true, sale_before_closing = true, sell_extra_cost = 0
 where home_plan = 'keep';
select is((select asset_id from public.user_loans where kind = 'credit'), null::bigint, 'home → other 로 바꾸면 연결 해제');
select is((select count(*)::int from public.user_loans where kind = 'credit'), 1, '대출은 그대로 남음');

-- H-67 연결된 home 삭제 → asset_id null, 대출 남음
delete from public.user_assets where home_plan = 'sell';
select is((select asset_id from public.user_loans where kind = 'mortgage'), null::bigint, 'H-67 자산 삭제 → 대출 asset_id null');
select is((select balance from public.user_loans where kind = 'mortgage'), 40000, 'H-67 대출은 남음');

-- H-68 RLS: B 는 A 의 자산·대출을 못 봄, A 는 B 의 home 을 못 봄
select is((select count(*)::int from public.user_assets where id = current_setting('test.b_home')::bigint), 0, 'A: B 의 home 안 보임');
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.user_loans), 0, 'B: A 의 대출(연결 포함) 안 보임');
select is((select count(*)::int from public.user_assets), 1, 'B: 본인 home 1건만');

-- 옛 행 호환: 기존 other 자산은 그대로(자동 변환 없음)
select is((select count(*)::int from public.user_assets where kind = 'other' and home_plan is not null), 0, 'H-55 other 자산은 home 값 없음');

select * from finish();
rollback;

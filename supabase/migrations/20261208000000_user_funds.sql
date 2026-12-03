-- 내 자금(BANB-84 S3, BANB-90): 자산·대출 목록 + 기존 대출 DSR 환산 설정값 + 옛 종잣돈·기존 연 원리금 이관.
-- 금액은 만원 정수(0~9,999,999 = 기존 종잣돈 입력 상한 999억), 월 상환액 직접 입력만 원 단위.
-- 받는 값은 종류·금액·금리·기간·상환방식·체크뿐이다(금융기관명·계좌번호·메모 칸 없음, S5).
-- RLS: 본인 행만 select/insert/update/delete, anon 권한 없음. service_role 읽기 함수는 두지 않는다(S5).
-- 옛 user_profile.seed_money·existing_annual_debt 컬럼은 지우지 않는다(이관 후 계산에는 쓰지 않음).

-- ---------------------------------------------------------------------------
-- 자산
-- ---------------------------------------------------------------------------
create table public.user_assets (
  id                bigint  generated always as identity primary key,
  user_id           uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  kind              text    not null
                    constraint user_assets_kind_check check (kind in ('cash', 'investment', 'jeonse_deposit', 'other')),
  amount            integer not null
                    constraint user_assets_amount_check check (amount between 0 and 9999999),
  use_for_purchase  boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.user_assets is
  '내 자금 자산(S3). kind: cash 현금·예적금 / investment 투자자산 / jeonse_deposit 돌려받을 전세보증금 / other 기타. 금액 만원. use_for_purchase = "매수에 사용". 본인만.';

-- ---------------------------------------------------------------------------
-- 대출
-- ---------------------------------------------------------------------------
create table public.user_loans (
  id                     bigint   generated always as identity primary key,
  user_id                uuid     not null default auth.uid() references auth.users (id) on delete cascade,
  kind                   text     not null
                         constraint user_loans_kind_check check (kind in ('mortgage', 'credit', 'overdraft', 'jeonse', 'other')),
  -- 잔액 만원(마이너스통장은 사용액)
  balance                integer  not null
                         constraint user_loans_balance_check check (balance between 0 and 9999999),
  -- 마이너스통장 약정 한도 만원. 마이너스통장만 필수, 다른 종류는 비움
  credit_limit           integer
                         constraint user_loans_credit_limit_range check (credit_limit between 0 and 9999999),
  -- 연 %, 0~20, 소수 둘째 자리까지(3.555 는 반올림하지 않고 거절)
  interest_rate          numeric  not null
                         constraint user_loans_interest_rate_check
                         check (interest_rate between 0 and 20 and interest_rate * 100 = trunc(interest_rate * 100)),
  remaining_months       smallint not null
                         constraint user_loans_remaining_months_check check (remaining_months between 1 and 600),
  repayment              text     not null
                         constraint user_loans_repayment_check check (repayment in ('annuity', 'equal_principal', 'bullet')),
  -- 직접 입력한 월 상환액(원). null = 자동 계산
  monthly_payment_won    bigint
                         constraint user_loans_monthly_check check (monthly_payment_won between 0 and 99999990000),
  repay_before_purchase  boolean  not null default false,
  -- 전세대출만: "1주택 보유 중 수도권·규제지역 전세대출"
  jeonse_regulated       boolean  not null default false,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint user_loans_overdraft_limit check ((kind = 'overdraft') = (credit_limit is not null)),
  constraint user_loans_overdraft_used check (credit_limit is null or balance <= credit_limit),
  constraint user_loans_jeonse_flag check (not jeonse_regulated or kind = 'jeonse')
);
comment on table public.user_loans is
  '내 자금 대출(S3). kind: mortgage 주담대 / credit 신용대출 / overdraft 마이너스통장 / jeonse 전세대출 / other 기타. '
  '금액 만원(마이너스통장 balance = 사용액, credit_limit = 약정 한도). monthly_payment_won = 직접 입력 월 상환액(원, null = 자동). 본인만.';

create trigger user_assets_set_updated_at
  before update on public.user_assets
  for each row execute function public.set_updated_at();
create trigger user_loans_set_updated_at
  before update on public.user_loans
  for each row execute function public.set_updated_at();

-- 사용자당 각 20건(S3, QA Q9). 같은 사용자의 동시 insert 는 트랜잭션 잠금으로 줄 세운다(user_saved_filters 와 같은 방식).
create function public.user_funds_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(tg_table_name || ':' || new.user_id::text, 0));
  execute format('select count(*) from public.%I where user_id = $1', tg_table_name) into n using new.user_id;
  if n >= 20 then
    raise exception 'user_funds_limit: %는 20건까지예요', tg_table_name
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger user_assets_limit
  before insert or update of user_id on public.user_assets
  for each row execute function public.user_funds_limit();
create trigger user_loans_limit
  before insert or update of user_id on public.user_loans
  for each row execute function public.user_funds_limit();

do $$
declare
  t text;
begin
  foreach t in array array['user_assets', 'user_loans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy "own rows select" on public.%I for select to authenticated
                      using (user_id = (select auth.uid()))$p$, t);
    execute format($p$create policy "own rows insert" on public.%I for insert to authenticated
                      with check (user_id = (select auth.uid()))$p$, t);
    execute format($p$create policy "own rows update" on public.%I for update to authenticated
                      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))$p$, t);
    execute format($p$create policy "own rows delete" on public.%I for delete to authenticated
                      using (user_id = (select auth.uid()))$p$, t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 기존 대출 DSR 환산 설정값(S3). 단위 테스트가 아래 $seed$ JSON 을 그대로 읽는다(형식을 바꾸면 테스트도 함께).
--   amortization_years       신용대출·마이너스통장 원금 환산 연수(잔액·한도 ÷ N년)
--   credit_method            amortization = 잔액 ÷ N년 + 이자 / actual = 앞으로 12개월 실제 상환액 [추정, 원문 미확인]
--   overdraft_basis          limit = 약정 한도 기준 / used = 사용액 기준 (이자의 기준액은 [추정])
--   jeonse_interest_if_flagged  true = "1주택·수도권·규제지역" 체크한 전세대출만 이자를 반영
-- ---------------------------------------------------------------------------
insert into public.policy_rules
  (key, region_scope, value, effective_from, effective_to, source_url, checked_on, verified, note)
select key, region_scope, value, effective_from, effective_to, source_url, checked_on, verified, note
from jsonb_to_recordset($seed$
[
  {
    "key": "dsr.existing_loan", "region_scope": "all",
    "value": {
      "amortization_years": 5,
      "credit_method": "amortization",
      "overdraft_basis": "limit",
      "jeonse_interest_if_flagged": true
    },
    "effective_from": "2025-10-16", "effective_to": null,
    "source_url": null,
    "checked_on": "2026-12-03", "verified": false,
    "note": "기존 대출 DSR 연 원리금 환산(BANB-84 S3). 출처: 금융위 2025-10-15 대출수요 관리 강화 FAQ, 금감원 DSR 산정기준. 신용대출·마이너스통장 5년 환산, 1주택 보유자 수도권·규제지역 전세대출 이자 반영. 마이너스통장 이자 기준액(한도)과 분할상환 신용대출 처리는 원문 미확인이라 verified=false"
  }
]
$seed$::jsonb) as x(
  key text, region_scope text, value jsonb, effective_from date, effective_to date,
  source_url text, checked_on date, verified boolean, note text
);

-- ---------------------------------------------------------------------------
-- 옛 종잣돈·기존 연 원리금 이관(S3, QA MIG). 이관 전후 엔진 입력이 같아야 한다.
--   seed_money       → 현금·예적금 자산 1건("매수에 사용"). 0 이면 0원 자산 1건, null 이면 만들지 않는다.
--   existing_annual_debt(만원) → 기타 대출 1건: 잔액 0, 직접 입력 월 상환액 = floor(연 원리금 × 10000 ÷ 12)원, 남은 12개월.
--     DSR 반영 = 월 × 12 = 연 원리금 − (0~11원) → 만원 미만 올림하면 원래 값과 같다(1,205 같은 12로 안 나뉘는 값 포함).
-- 이미 자산(대출)이 있는 사용자는 건드리지 않는다(두 번 실행해도 중복 없음).
-- ---------------------------------------------------------------------------
insert into public.user_assets (user_id, kind, amount, use_for_purchase)
select p.user_id, 'cash', least(greatest(p.seed_money, 0), 9999999), true
from public.user_profile p
where p.seed_money is not null
  and not exists (select 1 from public.user_assets a where a.user_id = p.user_id);

insert into public.user_loans (user_id, kind, balance, interest_rate, remaining_months, repayment, monthly_payment_won)
select p.user_id, 'other', 0, 0, 12, 'annuity', (p.existing_annual_debt::bigint * 10000) / 12
from public.user_profile p
where p.existing_annual_debt > 0
  and not exists (select 1 from public.user_loans l where l.user_id = p.user_id);

comment on column public.user_profile.seed_money is
  '옛 종잣돈(만원). BANB-90 에서 user_assets 로 이관했고 계산에는 더 쓰지 않는다(컬럼은 유지).';
comment on column public.user_profile.existing_annual_debt is
  '옛 기존 대출 연간 원리금(만원). BANB-90 에서 user_loans 로 이관했고 계산에는 더 쓰지 않는다(컬럼은 유지).';

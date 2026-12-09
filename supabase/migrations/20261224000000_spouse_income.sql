-- 부부합산 소득(BANB-147, 부모 BANB-145). QA tc-my-funds-v2 I-10·I-11.
-- annual_income 은 이제 "본인" 연소득으로 해석한다. 기존 값은 옮기지 않는다(자동 이관 없음 — 옛 행은 화면에서 1회 안내).
-- DSR 소득 = 본인 + (include_spouse_income 이고 spouse_income 이 있으면) 배우자. 계산은 앱(lib/myFunds householdIncome).

alter table public.user_profile
  add column spouse_income integer check (spouse_income >= 0),
  add column include_spouse_income boolean not null default true;

comment on column public.user_profile.annual_income is '본인 연소득(세전) 만원, null = 미입력 (BANB-147 부터 본인 몫만)';
comment on column public.user_profile.spouse_income is '배우자 연소득(세전) 만원, null = 미입력 (BANB-147)';
comment on column public.user_profile.include_spouse_income is
  '배우자 소득을 DSR 소득에 합산(공동 차주). spouse_income 이 null 이면 의미 없음 (BANB-147)';

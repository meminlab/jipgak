-- 보유 주택 자산(BANB-148, 부모 BANB-145). QA tc-my-funds-v2 H-60~H-68·H-83, H-37.
--   user_assets.kind 에 'home'(보유 주택, amount = 시세 만원) 추가 + home 전용 컬럼 3개.
--     home_plan           'sell'(팔고 갈아타기·처분조건부) / 'keep'(계속 보유·추가 구입). home 이면 필수, 아니면 null.
--     sell_extra_cost     기타 매도 비용(양도세 등 직접 입력, 만원). home 이 아니면 0.
--     sale_before_closing 매도 대금 받는 때: true = 잔금 전에 판다(기본) / false = 먼저 사고 6개월 안에 판다. home 이 아니면 true.
--     use_for_purchase    home 은 계획으로 대신: sell = true, keep = false 로만 저장(다른 값은 거부, H-63).
--   user_loans.asset_id  "이 주택 담보 대출" 연결. 본인의 home 자산만(트리거), 자산을 지우면 null(대출은 남음).
--   기존 other 자산은 그대로 둔다(자동 변환 없음, 화면에서 1회 안내).
--   policy_rules tax.acquisition.second_house: 1주택 보유하며 추가 구입 취득세(조정지역 8%, 그 외 일반세율).
-- 계산은 앱(lib/calc/funds·engine). 이 파일은 저장 구조와 정책 행만.

-- ---------------------------------------------------------------------------
-- 자산: home 종류 + 전용 컬럼
-- ---------------------------------------------------------------------------
alter table public.user_assets drop constraint user_assets_kind_check;
alter table public.user_assets
  add constraint user_assets_kind_check check (kind in ('cash', 'investment', 'jeonse_deposit', 'other', 'home')),
  add column home_plan text
    constraint user_assets_home_plan_check check (home_plan in ('sell', 'keep')),
  add column sell_extra_cost integer not null default 0
    constraint user_assets_sell_extra_cost_check check (sell_extra_cost between 0 and 9999999),
  add column sale_before_closing boolean not null default true,
  -- home 이면 계획 필수, 아니면 home 전용 값은 기본값만
  add constraint user_assets_home_fields check (
    case when kind = 'home'
      then home_plan is not null and use_for_purchase = (home_plan = 'sell')
      else home_plan is null and sell_extra_cost = 0 and sale_before_closing
    end
  );

comment on table public.user_assets is
  '내 자금 자산(S3). kind: cash 현금·예적금 / investment 투자자산 / jeonse_deposit 돌려받을 전세보증금 / other 기타 / home 보유 주택(BANB-148, amount = 시세). '
  '금액 만원. use_for_purchase = "매수에 사용"(home 은 sell = true, keep = false 고정). 본인만.';
comment on column public.user_assets.home_plan is 'home 전용: sell 팔고 갈아타기(처분조건부) / keep 계속 보유(추가 구입). home 이 아니면 null (BANB-148)';
comment on column public.user_assets.sell_extra_cost is 'home 전용: 기타 매도 비용(양도세 등 직접 입력) 만원. home 이 아니면 0 (BANB-148)';
comment on column public.user_assets.sale_before_closing is
  'home 전용: 매도 대금 받는 때. true = 잔금 전에 판다(기본) / false = 먼저 사고 6개월 안에 판다. home 이 아니면 true (BANB-148)';

-- home → 다른 종류로 바꾸면 연결된 대출의 연결을 끊는다(대출은 남음). 지울 때는 FK on delete set null.
create function public.user_assets_unlink_loans()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.user_loans set asset_id = null where asset_id = new.id;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 대출: 보유 주택 연결
-- ---------------------------------------------------------------------------
alter table public.user_loans
  add column asset_id bigint references public.user_assets (id) on delete set null;
create index user_loans_asset_id_idx on public.user_loans (asset_id) where asset_id is not null;
comment on column public.user_loans.asset_id is
  '이 대출이 담보로 잡힌 보유 주택(user_assets.kind = home, 본인 것만). 자산을 지우거나 home 이 아니게 바꾸면 null (BANB-148)';

create trigger user_assets_unlink_loans
  after update of kind on public.user_assets
  for each row when (old.kind = 'home' and new.kind <> 'home')
  execute function public.user_assets_unlink_loans();

-- 본인의 home 자산만 연결할 수 있다(H-64~H-66). RLS 아래에서 실행되므로 다른 사용자 자산은 보이지 않아 거부된다.
create function public.user_loans_check_asset()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.asset_id is not null and not exists (
    select 1 from public.user_assets a
    where a.id = new.asset_id and a.user_id = new.user_id and a.kind = 'home'
  ) then
    raise exception 'user_loans_asset: 내 보유 주택에만 연결할 수 있어요'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger user_loans_check_asset
  before insert or update of asset_id, user_id on public.user_loans
  for each row execute function public.user_loans_check_asset();

-- ---------------------------------------------------------------------------
-- 정책 행: 1주택 보유하며 추가 구입 취득세(H-37). 단위 테스트가 아래 $seed$ JSON 을 그대로 읽는다.
--   regulated  { rate_pct: 8 }        조정대상지역 2번째 주택 8%(지방교육세·농특세는 기존 중과 규칙)
--   all        { use_general: true }  비조정지역은 일반세율(1~3%)
-- ---------------------------------------------------------------------------
insert into public.policy_rules
  (key, region_scope, value, effective_from, effective_to, source_url, checked_on, verified, note)
select key, region_scope, value, effective_from, effective_to, source_url, checked_on, verified, note
from jsonb_to_recordset($seed$
[
  {
    "key": "tax.acquisition.second_house", "region_scope": "regulated",
    "value": { "rate_pct": 8 },
    "effective_from": "2020-08-12", "effective_to": null,
    "source_url": "https://www.law.go.kr/법령/지방세법",
    "checked_on": "2026-12-09", "verified": false,
    "note": "⚠️ 1주택 보유자가 집을 팔지 않고 조정대상지역 주택을 추가 취득(2주택) 8%. 지방세법 §13의2(국가법령정보센터). 일시적 2주택(처분조건부)은 해당 없음(일반세율). BANB-148"
  },
  {
    "key": "tax.acquisition.second_house", "region_scope": "all",
    "value": { "use_general": true },
    "effective_from": "2020-08-12", "effective_to": null,
    "source_url": "https://www.law.go.kr/법령/지방세법",
    "checked_on": "2026-12-09", "verified": false,
    "note": "⚠️ 1주택 보유자가 비조정지역 주택을 추가 취득(2주택)하면 일반세율(tax.acquisition.general). 지방세법 §13의2. BANB-148"
  }
]
$seed$::jsonb) as x(
  key text, region_scope text, value jsonb, effective_from date, effective_to date,
  source_url text, checked_on date, verified boolean, note text
);

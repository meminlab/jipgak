-- 외부 API 하루 호출 수 기록 (BANB-134, 명세 BANB-133 "기획 명세 v1")
--
-- 추천 카드 출퇴근 시간(카카오맵 대중교통 길찾기)을 부르는 Edge Function(commute-time)이 부르기 **전에** 1건씩 받아 간다.
--   - 하루 = 서울(KST) 날짜. 하루 상한(800건)에 닿으면 더 주지 않는다(+1 하지 않음 — 실제로 부를 때만 센다).
--   - 카카오가 `400 / -10`(무료 쿼터 소진)을 주면 quota_exhausted_at 을 남기고, 그날은 더 주지 않는다.
--   - 실패한 호출(오류·경로 없음·-10)도 이미 받아 간 1건이므로 그대로 센다.
-- 결과(소요 시간)·단지·근무지·사용자·좌표는 저장하지 않는다(카카오 운영정책 제5조 20·30호, 결정 기록 1). 날짜·API·호출 수·소진 시각뿐.
--
-- 권한: service_role 전용. RLS 켬 + anon·authenticated 권한 없음. 함수도 service_role 만 실행.
-- 용량: API 1개 × 하루 1행 ≈ 연 365행.

create table public.api_daily_calls (
  day                 date        not null,                                    -- 서울 날짜
  api                 text        not null check (api ~ '^[a-z0-9_]{1,40}$'),  -- 예 'kakao_transit'
  calls               integer     not null default 0 check (calls >= 0),       -- 부르기 전에 받아 간 건수(실패 포함)
  quota_exhausted_at  timestamptz,                                             -- `-10` 을 받은 시각(그날 멈춤)
  updated_at          timestamptz not null default now(),
  primary key (day, api)
);

comment on table public.api_daily_calls is
  '외부 API 하루(서울 날짜) 호출 수와 쿼터 소진 시각(BANB-134). 결과 값은 저장하지 않는다. service_role 전용.';

alter table public.api_daily_calls enable row level security;
revoke all on table public.api_daily_calls from public, anon, authenticated;
grant select, insert, update, delete on table public.api_daily_calls to service_role;

-- ---------------------------------------------------------------------------
-- claim_api_call(api, day, cap): 1건 받아 가기(원자적). 두 요청이 동시에 와도 cap 을 넘지 않는다(행 잠금).
--   반환 {"granted": true|false, "reason": null|'quota'|'cap', "calls": 받은 뒤 건수}
--   - 그날 소진 표시가 있으면 granted=false, reason='quota' (calls 그대로)
--   - calls >= cap 이면 granted=false, reason='cap' (calls 그대로)
--   - 아니면 calls + 1, granted=true
-- ---------------------------------------------------------------------------
create or replace function public.claim_api_call(p_api text, p_day date, p_cap integer)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  r public.api_daily_calls;
begin
  if p_cap is null or p_cap < 0 then
    raise exception 'cap must be >= 0';
  end if;
  insert into public.api_daily_calls (day, api) values (p_day, p_api) on conflict (day, api) do nothing;
  select * into r from public.api_daily_calls where day = p_day and api = p_api for update;
  if r.quota_exhausted_at is not null then
    return jsonb_build_object('granted', false, 'reason', 'quota', 'calls', r.calls);
  end if;
  if r.calls >= p_cap then
    return jsonb_build_object('granted', false, 'reason', 'cap', 'calls', r.calls);
  end if;
  update public.api_daily_calls set calls = calls + 1, updated_at = now()
  where day = p_day and api = p_api
  returning * into r;
  return jsonb_build_object('granted', true, 'reason', null, 'calls', r.calls);
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_api_quota_exhausted(api, day): `-10` 을 받았을 때. 처음 받은 시각만 남긴다.
-- ---------------------------------------------------------------------------
create or replace function public.mark_api_quota_exhausted(p_api text, p_day date)
returns void
language sql
security invoker
set search_path = public
as $$
  insert into public.api_daily_calls (day, api, quota_exhausted_at) values (p_day, p_api, now())
  on conflict (day, api) do update
    set quota_exhausted_at = coalesce(public.api_daily_calls.quota_exhausted_at, excluded.quota_exhausted_at),
        updated_at = now();
$$;

revoke all on function public.claim_api_call(text, date, integer) from public, anon, authenticated;
revoke all on function public.mark_api_quota_exhausted(text, date) from public, anon, authenticated;
grant execute on function public.claim_api_call(text, date, integer) to service_role;
grant execute on function public.mark_api_quota_exhausted(text, date) to service_role;

-- ---------------------------------------------------------------------------
-- commute-time Edge Function(service_role)이 출발(단지)·도착(동 중심 = 그 동 단지 좌표 평균) 좌표를 읽는다.
-- 클라우드 프로젝트는 service_role 에도 테이블을 자동으로 열지 않으므로(BANB-66) 필요한 칸만 읽기 권한을 준다.
-- ---------------------------------------------------------------------------
grant select (id, sigungu_code, umd_code, lat, lng) on public.complexes to service_role;

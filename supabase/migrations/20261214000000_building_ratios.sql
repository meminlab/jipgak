-- 용적률·건폐율 수집 (BANB-107, 명세 BANB-92 F7)
--
-- 건축물대장 총괄표제부·표제부로 단지 용적률·건폐율을 한 번만 받아 complexes 에 둔다(Edge Function collect-ratios).
-- 값 고르는 규칙은 supabase/functions/_shared/ratio.ts. 이 마이그레이션은 저장 칸과 대상·저장 함수만 만든다.
--
-- 컬럼
--   floor_area_ratio / building_coverage_ratio : 원값 numeric(대장 vlRat·bcRat 그대로, 반올림 없음). 미확인이면 null.
--   *_source : null = 아직 조회 안 함 / recap(총괄표제부) / title(표제부 주건축물 1동)
--              / 미확인 사유: no_address·block_jibun(주소 연결 실패) · not_registered(대장 0건) · no_value(0·빈 값)
--                · out_of_range(범위 밖) · conflict(총괄 값 다름) · multi_main(주건축물 2동 이상) · error(서로 다른 날 3번 연속 오류)
--              사유를 나눠 둔 것은 주소 연결 등이 나아지면 그 묶음만 다시 부르려는 것(Q20).
--   ratio_checked_at  : 확인한 시각. null 이면 아직 조회 전 → 수집 대상이고, 단지 상세는 용적률 줄을 숨긴다(Q22).
--   ratio_error_count / ratio_error_on : 호출 오류(HTTP·시간 초과·API 오류 코드)가 난 서로 다른 날 수와 마지막 날.
--              오류는 확인함으로 기록하지 않고 다음 묶음에서 다시 부른다. 같은 날 다시 부르지 않고, 3일째면 error 로 확인함.
--
-- 권한: complexes RLS·grant 는 바꾸지 않는다(새 컬럼은 기존 컬럼과 같은 공개 읽기 범위). 함수는 service_role 전용.
-- 디스크: 컬럼 추가만(상수 기본값 → 테이블 다시 쓰기 없음). 수집은 단지당 1번 update.

alter table public.complexes
  add column floor_area_ratio numeric check (floor_area_ratio >= 1 and floor_area_ratio <= 1500),
  add column building_coverage_ratio numeric check (building_coverage_ratio >= 1 and building_coverage_ratio <= 100),
  add column floor_area_ratio_source text,
  add column building_coverage_ratio_source text,
  add column ratio_checked_at timestamptz,
  add column ratio_error_count smallint not null default 0,
  add column ratio_error_on date;

alter table public.complexes
  add constraint complexes_far_source_check check (floor_area_ratio_source in
    ('recap', 'title', 'no_address', 'block_jibun', 'not_registered', 'no_value', 'out_of_range', 'conflict', 'multi_main', 'error')),
  add constraint complexes_bcr_source_check check (building_coverage_ratio_source in
    ('recap', 'title', 'no_address', 'block_jibun', 'not_registered', 'no_value', 'out_of_range', 'conflict', 'multi_main', 'error')),
  -- 값이 있으면 출처는 recap/title, 없으면 사유(또는 조회 전 null)
  add constraint complexes_far_value_check check
    ((floor_area_ratio is not null) = coalesce(floor_area_ratio_source in ('recap', 'title'), false)),
  add constraint complexes_bcr_value_check check
    ((building_coverage_ratio is not null) = coalesce(building_coverage_ratio_source in ('recap', 'title'), false)),
  -- 확인함이면 두 출처가 모두 있고, 조회 전이면 둘 다 없다
  add constraint complexes_ratio_checked_check check (
    (ratio_checked_at is null and floor_area_ratio_source is null and building_coverage_ratio_source is null)
    or (ratio_checked_at is not null and floor_area_ratio_source is not null and building_coverage_ratio_source is not null));

comment on column public.complexes.floor_area_ratio is
  '용적률 % 원값(건축물대장 vlRat, 1~1,500). 화면·필터는 정수 내림. null = 미확인 또는 조회 전(ratio_checked_at 으로 구분). BANB-107';
comment on column public.complexes.building_coverage_ratio is
  '건폐율 % 원값(건축물대장 bcRat, 1~100). 화면·필터는 정수 내림. null = 미확인 또는 조회 전. BANB-107';
comment on column public.complexes.floor_area_ratio_source is
  'recap(총괄표제부) / title(표제부 주건축물 1동) / 미확인 사유(no_address·block_jibun·not_registered·no_value·out_of_range·conflict·multi_main·error). null = 조회 전';
comment on column public.complexes.building_coverage_ratio_source is '건폐율 출처·미확인 사유. 값은 floor_area_ratio_source 와 같다';
comment on column public.complexes.ratio_checked_at is '용적률·건폐율 확인 시각(미확인 포함). null = 아직 조회 안 함 → 수집 대상';
comment on column public.complexes.ratio_error_count is '용적률·건폐율 조회 중 호출 오류가 난 서로 다른 날 수(3이면 error 로 확인함)';
comment on column public.complexes.ratio_error_on is '마지막으로 호출 오류가 난 날(서울). 같은 날에는 다시 부르지 않는다';

-- 조회 전 단지만 빨리 찾는다(전체 수집이 끝나면 새 단지 몇 건만 남는다)
create index complexes_ratio_pending_idx on public.complexes (id) where ratio_checked_at is null;

-- ---------------------------------------------------------------------------
-- 1. 대상: 조회 전이고 오늘 오류가 나지 않은 단지를 id 순으로 p_limit 개
--    pending = 조회 전이면서 오류가 한 번도 없는 단지 수(0이면 전체 1회 수집 완료 → cron 해제 신호)
-- ---------------------------------------------------------------------------
create function public.ratio_targets(p_today date, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'targets', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'sigungu_code', c.sigungu_code, 'umd_code', c.umd_code,
               'jibun', c.jibun, 'bonbun', c.bonbun, 'bubun', c.bubun) order by c.id)
      from (
        select id, sigungu_code, umd_code, jibun, bonbun, bubun
        from public.complexes
        where ratio_checked_at is null
          and (ratio_error_on is null or ratio_error_on < p_today)
        order by id
        limit greatest(p_limit, 0)
      ) c), '[]'::jsonb),
    'pending', (select count(*) from public.complexes where ratio_checked_at is null and ratio_error_count = 0));
$$;
comment on function public.ratio_targets is
  '용적률·건폐율 수집 대상(조회 전, 오늘 오류 없음) + pending(조회 전·오류 없음 단지 수). service_role 전용. BANB-107';

-- ---------------------------------------------------------------------------
-- 2. 결과 저장: [{id, far, bcr, far_source, bcr_source}] (far·bcr = 원값 문자열 또는 null)
--    조회 전인 단지만 고친다(확인한 단지는 덮어쓰지 않음). 고친 행 수를 돌려준다.
-- ---------------------------------------------------------------------------
create function public.save_ratios(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'save_ratios: p_rows must be a json array' using errcode = '22023';
  end if;

  update public.complexes c
  set floor_area_ratio = nullif(r ->> 'far', '')::numeric,
      building_coverage_ratio = nullif(r ->> 'bcr', '')::numeric,
      floor_area_ratio_source = r ->> 'far_source',
      building_coverage_ratio_source = r ->> 'bcr_source',
      ratio_checked_at = now()
  from jsonb_array_elements(p_rows) as r
  where c.id = (r ->> 'id')::integer
    and c.ratio_checked_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.save_ratios is '용적률·건폐율 조회 결과 저장(조회 전 단지만). service_role 전용. BANB-107';

-- ---------------------------------------------------------------------------
-- 3. 호출 오류 기록: 오늘 처음 오류가 난 단지만 센다. 서로 다른 날 3번째면 error 로 확인함 처리.
--    돌려주는 값 = 이번에 error 로 확인함 처리한 단지 수.
-- ---------------------------------------------------------------------------
create function public.record_ratio_errors(p_ids integer[], p_today date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_final integer;
begin
  with u as (
    update public.complexes c
    set ratio_error_count = c.ratio_error_count + 1,
        ratio_error_on = p_today,
        floor_area_ratio_source = case when c.ratio_error_count + 1 >= 3 then 'error' end,
        building_coverage_ratio_source = case when c.ratio_error_count + 1 >= 3 then 'error' end,
        ratio_checked_at = case when c.ratio_error_count + 1 >= 3 then now() end
    where c.id = any(p_ids)
      and c.ratio_checked_at is null
      and (c.ratio_error_on is null or c.ratio_error_on < p_today)
    returning c.ratio_checked_at
  )
  select count(*) filter (where ratio_checked_at is not null)::integer into v_final from u;
  return v_final;
end;
$$;
comment on function public.record_ratio_errors is
  '용적률·건폐율 호출 오류 기록(하루 1번만 셈). 서로 다른 날 3번째면 error 로 확인함. service_role 전용. BANB-107';

-- ---------------------------------------------------------------------------
-- 권한: service_role 전용
-- ---------------------------------------------------------------------------
revoke all on function public.ratio_targets(date, integer) from public, anon, authenticated;
revoke all on function public.save_ratios(jsonb) from public, anon, authenticated;
revoke all on function public.record_ratio_errors(integer[], date) from public, anon, authenticated;
grant execute on function public.ratio_targets(date, integer) to service_role;
grant execute on function public.save_ratios(jsonb) to service_role;
grant execute on function public.record_ratio_errors(integer[], date) to service_role;

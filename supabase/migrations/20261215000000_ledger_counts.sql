-- 세대수·주차 빈칸 채우기 — 건축물대장 (BANB-123, 상위 BANB-121)
--
-- 용적률 수집(BANB-107, collect-ratios)이 받는 총괄표제부·표제부 응답의 세대수(hhldCnt)·주차 대수를 같이 저장한다.
-- 값 고르는 규칙은 supabase/functions/_shared/counts.ts. 이 마이그레이션은 저장 칸과 대상·저장·오류 함수만 고친다.
--
-- K-apt 칸(households·parking_spaces)과 분리한다: K-apt 동기화(refresh_complex_matches)는 미연결 단지의 K-apt 칸을 null 로 쓰므로
-- 대장 값을 같은 칸에 두면 지워진다. 화면·필터는 둘을 합친다(K-apt 가 있으면 K-apt, 없으면 대장 — 항목마다 따로, src/lib/counts.ts).
-- K-apt 쓰기 경로는 고치지 않는다.
--
-- 컬럼
--   ledger_households / ledger_parking_spaces : 대장 세대수 / 총주차대수(1 이상 정수). 미확인이면 null.
--   ledger_households_source / ledger_parking_source :
--     null = 아직 조회 안 함 / recap(총괄표제부) / title(표제부 합)
--     / 미확인 사유: no_address·block_jibun(주소 연결 실패) · shared_lot(같은 지번을 2개 이상 단지가 씀) · not_registered(대장 0건)
--       · no_value(0·빈 값) · conflict(총괄 값 다름) · title_skipped(총괄에 없고 표제부는 안 부름) · incomplete(표제부 끝까지 못 받음)
--       · residential_zero(표제부 주거 용도 주건축물에 0세대 동) · error(서로 다른 날 3번 연속 오류)
--   ledger_counts_checked_at : 확인한 시각. null 이면 수집 대상(용적률을 이미 확인한 단지도 세대수만 다시 확인한다 = 재개 컬럼).
--
-- 수집 대상 = ledger_counts_checked_at is null. 용적률 조회 전(ratio_checked_at null)이면 세대수도 조회 전이다(제약).
-- 오류 칸(ratio_error_count·ratio_error_on)은 두 수집이 같은 호출이라 함께 쓴다.
--
-- 권한: complexes RLS·grant 는 바꾸지 않는다(새 컬럼은 기존 컬럼과 같은 공개 읽기). 함수는 service_role 전용(기존 그대로).
-- 디스크: 컬럼 추가만(기본값 없음 → 테이블 다시 쓰기 없음). 아래 update 는 이미 용적률을 확인한 단지(12-04 기준 약 100곳)만.

alter table public.complexes
  add column ledger_households integer check (ledger_households >= 1),
  add column ledger_parking_spaces integer check (ledger_parking_spaces >= 1),
  add column ledger_households_source text,
  add column ledger_parking_source text,
  add column ledger_counts_checked_at timestamptz;

alter table public.complexes
  add constraint complexes_ledger_hh_source_check check (ledger_households_source in
    ('recap', 'title', 'no_address', 'block_jibun', 'shared_lot', 'not_registered', 'no_value', 'conflict', 'title_skipped', 'incomplete', 'residential_zero', 'error')),
  add constraint complexes_ledger_pk_source_check check (ledger_parking_source in
    ('recap', 'title', 'no_address', 'block_jibun', 'shared_lot', 'not_registered', 'no_value', 'conflict', 'title_skipped', 'incomplete', 'residential_zero', 'error')),
  -- 값이 있으면 출처는 recap/title, 없으면 사유(또는 조회 전 null)
  add constraint complexes_ledger_hh_value_check check
    ((ledger_households is not null) = coalesce(ledger_households_source in ('recap', 'title'), false)),
  add constraint complexes_ledger_pk_value_check check
    ((ledger_parking_spaces is not null) = coalesce(ledger_parking_source in ('recap', 'title'), false)),
  -- 확인함이면 두 출처가 모두 있고, 조회 전이면 둘 다 없다
  add constraint complexes_ledger_counts_checked_check check (
    (ledger_counts_checked_at is null and ledger_households_source is null and ledger_parking_source is null)
    or (ledger_counts_checked_at is not null and ledger_households_source is not null and ledger_parking_source is not null)),
  -- 용적률 조회 전이면 세대수도 조회 전(같은 호출로 받으므로)
  add constraint complexes_ledger_counts_after_ratio_check check (ratio_checked_at is not null or ledger_counts_checked_at is null);

comment on column public.complexes.ledger_households is
  '세대수(건축물대장 hhldCnt, BANB-123). K-apt households 가 없을 때 화면·필터가 쓴다. null = 미확인 또는 조회 전';
comment on column public.complexes.ledger_parking_spaces is
  '총주차대수(건축물대장 옥내·옥외 자주식·기계식 합, BANB-123). K-apt parking_spaces 가 없을 때 쓴다';
comment on column public.complexes.ledger_households_source is
  'recap(총괄표제부) / title(표제부 주건축물 합) / 미확인 사유(no_address·block_jibun·shared_lot·not_registered·no_value·conflict·title_skipped·incomplete·residential_zero·error). null = 조회 전';
comment on column public.complexes.ledger_parking_source is '대장 주차 출처·미확인 사유. 값은 ledger_households_source 와 같다(표제부는 전체 행 합)';
comment on column public.complexes.ledger_counts_checked_at is '대장 세대수·주차 확인 시각(미확인 포함). null = 수집 대상(용적률 확인한 단지도 다시 부름)';
comment on column public.complexes.ratio_error_count is '대장 조회(용적률·세대수 같은 호출) 중 호출 오류가 난 서로 다른 날 수(3이면 error 로 확인함)';

-- 이미 용적률을 확인한 단지: 호출 없이 정해지는 사유는 그대로 옮기고, 나머지는 세대수만 다시 부른다(오류 셈은 새로 시작).
update public.complexes
set ledger_households_source = floor_area_ratio_source,
    ledger_parking_source = floor_area_ratio_source,
    ledger_counts_checked_at = now()
where ratio_checked_at is not null
  and floor_area_ratio_source in ('no_address', 'block_jibun', 'error');
update public.complexes
set ratio_error_count = 0, ratio_error_on = null
where ratio_checked_at is not null and ledger_counts_checked_at is null and ratio_error_count > 0;

-- 수집 대상(용적률 조회 전 + 세대수만 다시)은 이 인덱스로 찾는다. 용적률 조회 전은 이것의 부분집합이라 옛 인덱스는 지운다.
drop index public.complexes_ratio_pending_idx;
create index complexes_ledger_pending_idx on public.complexes (id) where ledger_counts_checked_at is null;

-- ---------------------------------------------------------------------------
-- 1. 대상: 세대수 조회 전이고 오늘 오류가 나지 않은 단지를 id 순으로 p_limit 개
--    ratio_done = 용적률은 이미 확인함(세대수만 저장), shared_lot = 같은 지번을 다른 단지도 씀(세대수·주차 미확인)
--    pending = 세대수 조회 전이면서 오류가 한 번도 없는 단지 수(0이면 전체 1회 수집 완료 → backfill cron 해제 신호)
-- ---------------------------------------------------------------------------
create or replace function public.ratio_targets(p_today date, p_limit integer)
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
               'jibun', c.jibun, 'bonbun', c.bonbun, 'bubun', c.bubun,
               'ratio_done', c.ratio_checked_at is not null,
               'shared_lot', exists (
                 select 1 from public.complexes o
                 where o.id <> c.id
                   and o.sigungu_code = c.sigungu_code
                   and o.umd_code = c.umd_code
                   and o.bonbun = c.bonbun
                   and coalesce(o.bubun, 0) = coalesce(c.bubun, 0)
                   and (coalesce(o.jibun, '') ~ '^\s*산') = (coalesce(c.jibun, '') ~ '^\s*산'))) order by c.id)
      from (
        select id, sigungu_code, umd_code, jibun, bonbun, bubun, ratio_checked_at
        from public.complexes
        where ledger_counts_checked_at is null
          and (ratio_error_on is null or ratio_error_on < p_today)
        order by id
        limit greatest(p_limit, 0)
      ) c), '[]'::jsonb),
    'pending', (select count(*) from public.complexes where ledger_counts_checked_at is null and ratio_error_count = 0));
$$;
comment on function public.ratio_targets is
  '대장 수집 대상(세대수 조회 전, 오늘 오류 없음) + ratio_done·shared_lot + pending. service_role 전용. BANB-107·BANB-123';

-- ---------------------------------------------------------------------------
-- 2. 결과 저장: [{id, far, bcr, far_source, bcr_source, hh, pk, hh_source, pk_source}]
--    용적률은 조회 전인 단지만, 세대수·주차는 세대수 조회 전인 단지만 고친다(확인한 값은 덮어쓰지 않음).
--    *_source 키가 없는 쪽은 건드리지 않는다(옛 함수가 보낸 행이면 세대수는 조회 전으로 남아 다시 부른다).
--    고친 행 수를 돌려준다.
-- ---------------------------------------------------------------------------
create or replace function public.save_ratios(p_rows jsonb)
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
  set floor_area_ratio = case when r.ratio then nullif(r.j ->> 'far', '')::numeric else c.floor_area_ratio end,
      building_coverage_ratio = case when r.ratio then nullif(r.j ->> 'bcr', '')::numeric else c.building_coverage_ratio end,
      floor_area_ratio_source = case when r.ratio then r.j ->> 'far_source' else c.floor_area_ratio_source end,
      building_coverage_ratio_source = case when r.ratio then r.j ->> 'bcr_source' else c.building_coverage_ratio_source end,
      ratio_checked_at = case when r.ratio then now() else c.ratio_checked_at end,
      ledger_households = case when r.counts then nullif(r.j ->> 'hh', '')::integer else c.ledger_households end,
      ledger_parking_spaces = case when r.counts then nullif(r.j ->> 'pk', '')::integer else c.ledger_parking_spaces end,
      ledger_households_source = case when r.counts then r.j ->> 'hh_source' else c.ledger_households_source end,
      ledger_parking_source = case when r.counts then r.j ->> 'pk_source' else c.ledger_parking_source end,
      ledger_counts_checked_at = case when r.counts then now() else c.ledger_counts_checked_at end
  from (
    select x.j, (x.j ->> 'id')::integer as id,
           (x.j ? 'far_source') and cc.ratio_checked_at is null as ratio,
           -- 용적률 조회 전인데 용적률 결과가 없으면 세대수만 저장하지 않는다(제약: 용적률 조회 전이면 세대수도 조회 전)
           (x.j ? 'hh_source') and cc.ledger_counts_checked_at is null
             and (cc.ratio_checked_at is not null or x.j ? 'far_source') as counts
    from jsonb_array_elements(p_rows) as x(j)
    join public.complexes cc on cc.id = (x.j ->> 'id')::integer
  ) r
  where c.id = r.id
    and (r.ratio or r.counts);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.save_ratios is
  '대장 조회 결과 저장(용적률은 조회 전 단지만, 세대수·주차는 세대수 조회 전 단지만). service_role 전용. BANB-107·BANB-123';

-- ---------------------------------------------------------------------------
-- 3. 호출 오류 기록: 오늘 처음 오류가 난 단지만 센다. 서로 다른 날 3번째면 error 로 확인함 처리
--    (용적률은 조회 전일 때만, 세대수·주차는 항상 — 대상이 세대수 조회 전이므로).
--    돌려주는 값 = 이번에 error 로 확인함 처리한 단지 수.
-- ---------------------------------------------------------------------------
create or replace function public.record_ratio_errors(p_ids integer[], p_today date)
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
        floor_area_ratio_source = case when c.ratio_checked_at is not null then c.floor_area_ratio_source
                                       when c.ratio_error_count + 1 >= 3 then 'error' end,
        building_coverage_ratio_source = case when c.ratio_checked_at is not null then c.building_coverage_ratio_source
                                              when c.ratio_error_count + 1 >= 3 then 'error' end,
        ratio_checked_at = case when c.ratio_checked_at is not null then c.ratio_checked_at
                                when c.ratio_error_count + 1 >= 3 then now() end,
        ledger_households_source = case when c.ratio_error_count + 1 >= 3 then 'error' end,
        ledger_parking_source = case when c.ratio_error_count + 1 >= 3 then 'error' end,
        ledger_counts_checked_at = case when c.ratio_error_count + 1 >= 3 then now() end
    where c.id = any(p_ids)
      and c.ledger_counts_checked_at is null
      and (c.ratio_error_on is null or c.ratio_error_on < p_today)
    returning c.ledger_counts_checked_at
  )
  select count(*) filter (where ledger_counts_checked_at is not null)::integer into v_final from u;
  return v_final;
end;
$$;
comment on function public.record_ratio_errors is
  '대장 조회 호출 오류 기록(하루 1번만 셈). 서로 다른 날 3번째면 error 로 확인함. service_role 전용. BANB-107·BANB-123';

-- 권한: create or replace 는 기존 grant 를 유지한다(service_role 전용 그대로). 명시해 둔다.
revoke all on function public.ratio_targets(date, integer) from public, anon, authenticated;
revoke all on function public.save_ratios(jsonb) from public, anon, authenticated;
revoke all on function public.record_ratio_errors(integer[], date) from public, anon, authenticated;
grant execute on function public.ratio_targets(date, integer) to service_role;
grant execute on function public.save_ratios(jsonb) to service_role;
grant execute on function public.record_ratio_errors(integer[], date) to service_role;

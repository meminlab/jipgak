-- 공급면적 지연 수집 (명세 docs/spec-mvp.md 3절) — BANB-69
--
-- 단지 상세를 처음 열 때 Edge Function(supply-area)이 건축물대장 전유공용면적을 조회해 평형별 공급면적만 저장한다.
-- 원본(호실별 면적)은 저장하지 않는다. 컬럼은 init 스키마의 area_types.supply_area / supply_area_source /
-- supply_area_checked_at 을 그대로 쓴다(새 컬럼 없음).
--   supply_area_source = null      : 아직 조회 안 함(또는 조회 실패 → 다음 열기 때 다시)
--                        'ledger'    : 대장에서 찾음(supply_area 에 값)
--                        'not_found' : 조회했지만 못 찾음(블록 지번·부속지번·미등재·표본에 없는 평형) → 직접 입력 유도
--   supply_area_checked_at        : 마지막 조회 시각. 조회 중에는 잠금으로도 쓴다(아래).
--
-- service_role 은 테이블을 직접 읽고 쓰지 않는다(auto_expose_new_tables = false 와 같은 방식, BANB-66).
-- Edge Function 은 아래 두 함수만 부른다.

-- ---------------------------------------------------------------------------
-- 1. 조회 대상 + 잠금
--    공급면적을 아직 모르는 평형(source null)이 있으면 그 평형들의 checked_at 을 지금으로 바꿔 잠그고 돌려준다.
--    3분 안에 다른 호출이 잠근 평형은 건너뛴다(같은 단지를 동시에 열어도 API 를 두 번 부르지 않게).
--    조회가 실패해 저장하지 못하면 3분 뒤 다음 열기 때 다시 시도된다.
-- ---------------------------------------------------------------------------
create function public.claim_supply_area_target(p_complex_id integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_complex public.complexes%rowtype;
  v_areas   jsonb;
  v_pending integer;
begin
  select * into v_complex from public.complexes where id = p_complex_id;
  if not found then
    return jsonb_build_object('status', 'no_complex');
  end if;

  select count(*) into v_pending
  from public.area_types where complex_id = p_complex_id and supply_area_source is null;
  if v_pending = 0 then
    return jsonb_build_object('status', 'done');
  end if;

  with claimed as (
    update public.area_types
    set supply_area_checked_at = now()
    where complex_id = p_complex_id
      and supply_area_source is null
      and (supply_area_checked_at is null or supply_area_checked_at < now() - interval '3 minutes')
    returning id, exclusive_area
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'exclusive_area', exclusive_area) order by exclusive_area), '[]'::jsonb)
  into v_areas
  from claimed;

  if jsonb_array_length(v_areas) = 0 then
    return jsonb_build_object('status', 'busy');
  end if;

  return jsonb_build_object(
    'status', 'claimed',
    'complex', jsonb_build_object(
      'id', v_complex.id,
      'sigungu_code', v_complex.sigungu_code,
      'umd_code', v_complex.umd_code,
      'jibun', v_complex.jibun,
      'bonbun', v_complex.bonbun,
      'bubun', v_complex.bubun),
    'areas', v_areas);
end;
$$;
comment on function public.claim_supply_area_target is
  '공급면적 미조회 평형을 잠그고(checked_at = now) 단지 주소와 함께 돌려준다. status: claimed / done(모두 조회됨) / busy(다른 호출이 조회 중) / no_complex.';

-- ---------------------------------------------------------------------------
-- 2. 결과 저장: [{id, supply_cm2}] (supply_cm2 = 공급면적 × 100 정수, null = 못 찾음)
--    아직 source 가 null 인 평형만 고친다(이미 정해진 값은 덮어쓰지 않음). 고친 행 수를 돌려준다.
-- ---------------------------------------------------------------------------
create function public.save_supply_areas(p_complex_id integer, p_results jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with r as (
    select (e->>'id')::integer as id,
           nullif(e->>'supply_cm2', '')::integer as supply_cm2
    from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) e
  ),
  u as (
    update public.area_types a
    set supply_area = case when r.supply_cm2 > 0 then (r.supply_cm2 / 100.0)::numeric(6,2) end,
        supply_area_source = case when r.supply_cm2 > 0 then 'ledger' else 'not_found' end,
        supply_area_checked_at = now()
    from r
    where a.id = r.id
      and a.complex_id = p_complex_id
      and a.supply_area_source is null
    returning 1
  )
  select count(*)::integer from u;
$$;
comment on function public.save_supply_areas is
  '공급면적 조회 결과 저장. supply_cm2 > 0 → ledger, null → not_found. 이미 정해진 평형은 건드리지 않는다.';

-- ---------------------------------------------------------------------------
-- 권한: service_role 전용
-- ---------------------------------------------------------------------------
revoke all on function public.claim_supply_area_target(integer) from public, anon, authenticated;
revoke all on function public.save_supply_areas(integer, jsonb) from public, anon, authenticated;
grant execute on function public.claim_supply_area_target(integer) to service_role;
grant execute on function public.save_supply_areas(integer, jsonb) to service_role;

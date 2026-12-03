-- 난방 방식 수집 (BANB-94, 명세 BANB-92 F4)
--
-- 이 마이그레이션이 하는 것
--   1. kapt_complexes·complexes 에 heating_type(난방 방식, K-apt 기본정보 codeHeatNm 원문) 추가
--   2. upsert_kapt_info()    : 월 동기화가 heating_type 도 저장(복도유형과 같은 방식, 앞뒤 공백만 정리, 빈 값 = null)
--   3. save_kapt_heating()   : 이미 받은 단지의 재조회(기본정보만)로 heating_type 만 채운다. info_synced_at 은 건드리지 않는다.
--   4. match_complexes()     : K-apt 값을 complexes 로 복사할 때 heating_type 도 복사
-- 권한: 두 테이블의 RLS·grant 는 바꾸지 않는다(새 컬럼은 기존 컬럼과 같은 노출 범위).
-- 디스크: 컬럼 추가만(기본값 없음 → 테이블 다시 쓰기 없음). 값은 동기화·재조회가 채우고 매칭이 바뀐 행만 고친다.

alter table public.kapt_complexes add column heating_type text;
comment on column public.kapt_complexes.heating_type is
  '난방 방식. K-apt 기본정보 codeHeatNm 원문(앞뒤 공백만 정리, 빈 값 null). 예: 지역난방·개별난방·중앙난방';

alter table public.complexes add column heating_type text;
comment on column public.complexes.heating_type is
  '난방 방식(K-apt codeHeatNm 원문, match_complexes 가 복사). 지도 필터는 지역난방·개별난방·중앙난방과 정확히 같을 때만 일치, 그 밖은 미확인.';

-- ---------------------------------------------------------------------------
-- upsert_kapt_info: 20261202000000 과 같고 heating_type 만 더한다.
--   p_rows 원소: kapt_code, addr, road_addr, is_san, bonbun, bubun, approved_on, households, buildings,
--               hallway_type, heating_type, parking_spaces, builder
-- ---------------------------------------------------------------------------
create or replace function public.upsert_kapt_info(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'upsert_kapt_info: p_rows must be a json array' using errcode = '22023';
  end if;

  update public.kapt_complexes k
  set addr           = nullif(trim(r ->> 'addr'), ''),
      road_addr      = nullif(trim(r ->> 'road_addr'), ''),
      is_san         = (r ->> 'is_san')::boolean,
      bonbun         = (r ->> 'bonbun')::smallint,
      bubun          = (r ->> 'bubun')::smallint,
      approved_on    = (r ->> 'approved_on')::date,
      households     = (r ->> 'households')::integer,
      buildings      = (r ->> 'buildings')::smallint,
      hallway_type   = nullif(trim(r ->> 'hallway_type'), ''),
      heating_type   = nullif(trim(r ->> 'heating_type'), ''),
      parking_spaces = (r ->> 'parking_spaces')::integer,
      builder        = nullif(trim(r ->> 'builder'), ''),
      info_synced_at = now()
  from jsonb_array_elements(p_rows) as r
  where k.kapt_code = r ->> 'kapt_code';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.upsert_kapt_info is 'K-apt 기본·상세 정보 저장(목록에 있는 단지만). info_synced_at 을 갱신한다.';

-- ---------------------------------------------------------------------------
-- save_kapt_heating: 이미 받은 단지의 난방 재조회(기본정보만) 결과 저장. p_rows 원소: kapt_code, heating_type
--   info_synced_at 은 그대로 둔다(상세·다른 값은 다시 받지 않았으므로 월 회차 판단을 바꾸지 않는다).
-- ---------------------------------------------------------------------------
create function public.save_kapt_heating(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'save_kapt_heating: p_rows must be a json array' using errcode = '22023';
  end if;

  update public.kapt_complexes k
  set heating_type = nullif(trim(r ->> 'heating_type'), '')
  from jsonb_array_elements(p_rows) as r
  where k.kapt_code = r ->> 'kapt_code'
    and k.heating_type is distinct from nullif(trim(r ->> 'heating_type'), '');

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.save_kapt_heating is
  '난방 재조회(K-apt 기본정보만) 결과 저장. heating_type 만 바꾸고 info_synced_at 은 그대로 둔다. 바뀐 행 수를 돌려준다.';

-- ---------------------------------------------------------------------------
-- match_complexes: 20261206000000 과 같고 heating_type 복사만 더한다.
-- ---------------------------------------------------------------------------
create or replace function public.match_complexes(p_force boolean default false, p_max_changes integer default 1000)
returns jsonb
language plpgsql
security definer
set search_path = ''
-- CTE 행 수를 못 읽어 플래너가 "단지 × 매칭 결과" 중첩 루프(1.9만 × 6천 = 1.1억 비교)를 고른다. 해시 조인으로 고정한다.
set enable_nestloop = off
as $$
declare
  v_changed integer;
begin
  if not p_force and not exists (select 1 from public.complexes where match_status = 'pending') then
    return jsonb_build_object('skipped', true);
  end if;

  with c as (
    select x.id, x.sigungu_code, x.umd_code, x.bonbun, x.bubun, coalesce(x.jibun like '산%', false) as is_san,
           x.name_key as n1, coalesce(x.name_variants, '{}') as v
    from public.complexes x
  ),
  k as (
    select y.kapt_code, y.sigungu_code, y.umd_code, y.bonbun, y.bubun, coalesce(y.is_san, false) as is_san,
           y.info_synced_at, y.name_key as n1, coalesce(y.name_variants, '{}') as v
    from public.kapt_complexes y
  ),
  jib as (
    select c.id, k.kapt_code,
           (c.n1 = k.n1) as eq1, (c.v && k.v) as eqv,
           count(*) over (partition by c.id) as n_cand
    from c
    join k on k.sigungu_code = c.sigungu_code and k.umd_code = c.umd_code
          and k.bonbun = c.bonbun and k.bubun = c.bubun and k.is_san = c.is_san
    where c.bonbun > 0 and k.info_synced_at is not null
  ),
  jib_pick as (
    select distinct on (id) id, kapt_code
    from jib
    where n_cand = 1 or eq1 or eqv
    order by id, eq1 desc, eqv desc, kapt_code
  ),
  -- 이름 단계는 후보가 하나로 정해질 때만 연결한다(QA 경미 2, 2026-12-01).
  nm as (
    select c.id, k.kapt_code, (c.n1 = k.n1) as eq1,
           count(*) over (partition by c.id) as n_cand,
           count(*) filter (where c.n1 = k.n1) over (partition by c.id) as n_eq1
    from c
    join k on k.sigungu_code = c.sigungu_code and k.umd_code = c.umd_code
          and k.v && c.v
    where not exists (select 1 from jib_pick j where j.id = c.id)
  ),
  nm_pick as (
    select id, kapt_code
    from nm
    where (eq1 and n_eq1 = 1) or (n_eq1 = 0 and n_cand = 1)
  ),
  m as (
    select id, kapt_code, 'matched_jibun'::text as status from jib_pick
    union all
    select id, kapt_code, 'matched_name' from nm_pick
  ),
  target as (
    select c.id, m.kapt_code, coalesce(m.status, 'unmatched') as status,
           ka.approved_on, ka.households, ka.buildings, ka.hallway_type, ka.heating_type, ka.parking_spaces, ka.builder,
           ka.info_synced_at
    from c
    left join m on m.id = c.id
    left join public.kapt_complexes ka on ka.kapt_code = m.kapt_code
  ),
  diff as (
    select t.*
    from target t
    join public.complexes x on x.id = t.id
    where (x.kapt_code, x.match_status, x.approved_on, x.households, x.buildings, x.hallway_type, x.heating_type,
           x.parking_spaces, x.builder, x.kapt_synced_at)
          is distinct from
          (t.kapt_code, t.status, t.approved_on, t.households, t.buildings, t.hallway_type, t.heating_type,
           t.parking_spaces, t.builder, t.info_synced_at)
    order by t.id
    limit greatest(p_max_changes, 1)
  )
  update public.complexes x
  set kapt_code      = d.kapt_code,
      match_status   = d.status,
      approved_on    = d.approved_on,
      households     = d.households,
      buildings      = d.buildings,
      hallway_type   = d.hallway_type,
      heating_type   = d.heating_type,
      parking_spaces = d.parking_spaces,
      builder        = d.builder,
      kapt_synced_at = d.info_synced_at
  from diff d
  where x.id = d.id;
  get diagnostics v_changed = row_count;

  return (
    select jsonb_build_object(
      'changed', v_changed,
      'more', v_changed >= greatest(p_max_changes, 1),
      'total', count(*),
      'matched_jibun', count(*) filter (where match_status = 'matched_jibun'),
      'matched_name', count(*) filter (where match_status = 'matched_name'),
      'unmatched', count(*) filter (where match_status = 'unmatched'),
      'pending', count(*) filter (where match_status = 'pending'))
    from public.complexes
  );
end;
$$;
comment on function public.match_complexes is
  'aptSeq↔kaptCode 매칭과 K-apt 값(난방 포함) 복사. 저장된 이름 키 사용, 한 번에 최대 p_max_changes 행만 갱신(more=true 면 다시 호출).';

revoke all on function public.save_kapt_heating(jsonb) from public, anon, authenticated;
grant execute on function public.save_kapt_heating(jsonb) to service_role;

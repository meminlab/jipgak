-- 단지 매칭 statement timeout 해소 (BANB-67, 2026-12-02 운영 장애)
--
-- 증상: 12-02 정오부터 sync-complexes 가 매 호출 500 "match_complexes: canceling statement due to statement timeout".
--       PostgREST 호출은 authenticator 의 statement_timeout 8초를 받는다.
-- 원인(운영 실측): 매칭할 때마다 이름 변형(complex_name_variants)을 전체 단지에 대해 새로 계산했다.
--       complexes 18,795개 5.8초 + kapt_complexes 10,256개 3.1초 = 약 9초. 조인 자체는 0.2초.
-- 수정:
--   1. 이름 키(name_key)·변형(name_variants)을 컬럼에 저장한다. 이름·동 이름이 바뀔 때만 트리거가 다시 계산한다.
--   2. match_complexes 는 저장된 키만 읽고, 한 번에 바꾸는 행 수를 p_max_changes(기본 1,000)로 나눈다.
--      함수 안에서 enable_nestloop=off 로 해시 조인을 고정한다(중첩 루프 1.1억 비교 방지).
--      남은 변경이 있으면 more=true 를 돌려주고 호출 쪽(Edge Function)이 시간 안에서 다시 부른다.
--      첫 매칭(약 1.9만 행 갱신)을 한 문장으로 하지 않아 timeout·긴 트랜잭션·순간 디스크 I/O 를 피한다.
-- 디스크: 컬럼 채우기로 complexes·kapt_complexes 를 한 번 다시 쓴다(약 2.9만 행, 수 MB). 이후 매칭은 바뀐 행만 쓴다.

alter table public.complexes add column name_key text, add column name_variants text[];
alter table public.kapt_complexes add column name_key text, add column name_variants text[];
comment on column public.complexes.name_key is '매칭용 정규화 단지명(normalize_complex_name). 트리거가 이름·동 이름 변경 때만 갱신.';
comment on column public.complexes.name_variants is '매칭용 이름 변형 집합(complex_name_variants). 트리거가 이름·동 이름 변경 때만 갱신.';
comment on column public.kapt_complexes.name_key is '매칭용 정규화 단지명. 트리거가 갱신.';
comment on column public.kapt_complexes.name_variants is '매칭용 이름 변형 집합. 트리거가 갱신.';

create function public.set_name_match_keys()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.name_key := public.normalize_complex_name(new.name);
  new.name_variants := public.complex_name_variants(new.name, new.umd_name);
  return new;
end;
$$;
comment on function public.set_name_match_keys is 'complexes·kapt_complexes 의 name_key·name_variants 를 이름·동 이름에서 계산한다.';

create trigger complexes_name_match_keys
  before insert or update of name, umd_name on public.complexes
  for each row execute function public.set_name_match_keys();
create trigger kapt_complexes_name_match_keys
  before insert or update of name, umd_name on public.kapt_complexes
  for each row execute function public.set_name_match_keys();

-- 기존 행 채우기(마이그레이션은 postgres 권한이라 8초 제한을 받지 않는다)
update public.complexes
set name_key = public.normalize_complex_name(name),
    name_variants = public.complex_name_variants(name, umd_name);
update public.kapt_complexes
set name_key = public.normalize_complex_name(name),
    name_variants = public.complex_name_variants(name, umd_name);

-- ---------------------------------------------------------------------------
-- match_complexes: 규칙은 20261202000000 과 같다. 저장된 키를 쓰고, 바꾸는 행 수를 나눈다.
-- ---------------------------------------------------------------------------
drop function public.match_complexes(boolean);

create function public.match_complexes(p_force boolean default false, p_max_changes integer default 1000)
returns jsonb
language plpgsql
security definer
set search_path = ''
-- CTE 행 수를 못 읽어 플래너가 "단지 × 매칭 결과" 중첩 루프(1.9만 × 6천 = 1.1억 비교)를 고른다. 해시 조인으로 고정한다.
-- (운영 사본 로컬 실측: 변경 없는 실행 2.3초 → 0.09초, 1,000행 변경 실행 약 0.1초)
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
           ka.approved_on, ka.households, ka.buildings, ka.hallway_type, ka.parking_spaces, ka.builder,
           ka.info_synced_at
    from c
    left join m on m.id = c.id
    left join public.kapt_complexes ka on ka.kapt_code = m.kapt_code
  ),
  diff as (
    select t.*
    from target t
    join public.complexes x on x.id = t.id
    where (x.kapt_code, x.match_status, x.approved_on, x.households, x.buildings, x.hallway_type,
           x.parking_spaces, x.builder, x.kapt_synced_at)
          is distinct from
          (t.kapt_code, t.status, t.approved_on, t.households, t.buildings, t.hallway_type,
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
  'aptSeq↔kaptCode 매칭과 K-apt 값 복사. 저장된 이름 키 사용, 한 번에 최대 p_max_changes 행만 갱신(more=true 면 다시 호출).';

revoke all on function public.set_name_match_keys() from public, anon, authenticated;
revoke all on function public.match_complexes(boolean, integer) from public, anon, authenticated;
grant execute on function public.match_complexes(boolean, integer) to service_role;

-- 단지 동기화(K-apt)·단지 매칭·좌표 변환 (명세 docs/spec-mvp.md 3절) — BANB-67
--
-- 이 마이그레이션이 만드는 것
--   1. kapt_complexes        : K-apt 단지 원본(목록 + 기본·상세 정보). 매월 동기화. 수집 함수 전용(공개 안 함).
--   2. complexes 변경         : geocoded_at(좌표 변환 시도 시각) 추가, kapt_code 유니크 해제(실거래 단지 여러 개 → K-apt 1개 허용)
--   3. upsert_kapt_list() / upsert_kapt_info() : 수집 함수가 받은 K-apt 응답 저장
--   4. normalize_complex_name() / match_complexes() : aptSeq ↔ kaptCode 매칭 + K-apt 값(사용승인일·세대수·동수·복도유형·주차·시공사)을 complexes 에 복사
--   5. complexes_to_geocode() / save_geocodes() : 카카오 주소검색 대상 조회·결과 저장
-- 모든 함수는 service_role(sync-complexes Edge Function) 전용. anon/authenticated 는 실행 불가.

-- ---------------------------------------------------------------------------
-- 1. K-apt 단지 원본
--   실거래 단지(complexes)와 공통 키가 없어 따로 받아 두고 match_complexes() 로 연결한다.
--   목록(AptListService4)은 시군구별로, 기본·상세(AptBasisInfoServiceV5)는 단지마다 1번씩 받는다.
-- ---------------------------------------------------------------------------
create table public.kapt_complexes (
  kapt_code      text primary key,
  name           text not null,
  sigungu_code   text not null references public.sigungu_codes (code),
  umd_code       text check (umd_code ~ '^[0-9]{5}$'),  -- bjdCode 뒤 5자리
  umd_name       text,
  addr           text,      -- kaptAddr (지번 주소 + 단지명 원문)
  road_addr      text,      -- doroJuso
  is_san         boolean,   -- 지번이 산 번지
  bonbun         smallint,  -- kaptAddr 에서 읽은 본번 (못 읽으면 null)
  bubun          smallint,
  approved_on    date,      -- kaptUsedate
  households     integer,   -- kaptdaCnt
  buildings      smallint,  -- kaptDongCnt
  hallway_type   text,      -- codeHallNm (계단식/복도식/혼합식/기타)
  parking_spaces integer,   -- 상세 kaptdPcnt(지상) + kaptdPcntu(지하)
  builder        text,      -- kaptBcompany
  listed_at      timestamptz not null default now(),  -- 마지막으로 단지 목록에 나온 시각
  info_synced_at timestamptz                          -- 기본·상세 정보 마지막 동기화 (null = 아직)
);
comment on table public.kapt_complexes is
  'K-apt 단지 원본(목록+기본+상세). 매월 sync-complexes 가 갱신하고 match_complexes() 가 complexes 로 복사한다. 수집 함수 전용.';

create index kapt_complexes_umd_idx on public.kapt_complexes (sigungu_code, umd_code);

alter table public.kapt_complexes enable row level security;
revoke all on public.kapt_complexes from anon, authenticated;
-- Edge Function 이 동기화할 단지 목록을 직접 읽는다. 쓰기는 아래 security definer 함수로만.
grant select on public.kapt_complexes to service_role;

-- ---------------------------------------------------------------------------
-- 2. complexes 변경
-- ---------------------------------------------------------------------------
alter table public.complexes add column geocoded_at timestamptz;
comment on column public.complexes.geocoded_at is
  '카카오 주소검색 마지막 시도 시각. lat 이 null 이고 geocoded_at 이 있으면 변환 실패(30일 뒤 또는 K-apt 주소가 새로 생기면 다시 시도).';

-- 실거래 API 가 한 단지를 aptSeq 여러 개로 나누는 경우(동·주상복합 분리 등)가 있어 K-apt 1개에 여러 단지를 연결한다.
alter table public.complexes drop constraint complexes_kapt_code_key;
create index complexes_kapt_code_idx on public.complexes (kapt_code) where kapt_code is not null;

-- ---------------------------------------------------------------------------
-- 3. K-apt 응답 저장
-- ---------------------------------------------------------------------------
-- 단지 목록(시군구 1개분). p_rows 원소: kapt_code, name, umd_code, umd_name
create function public.upsert_kapt_list(p_sigungu_code text, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'upsert_kapt_list: p_rows must be a json array' using errcode = '22023';
  end if;

  insert into public.kapt_complexes as k (kapt_code, name, sigungu_code, umd_code, umd_name, listed_at)
  select distinct on (r ->> 'kapt_code')
    trim(r ->> 'kapt_code'), trim(r ->> 'name'), p_sigungu_code,
    nullif(trim(r ->> 'umd_code'), ''), nullif(trim(r ->> 'umd_name'), ''), now()
  from jsonb_array_elements(p_rows) as r
  where nullif(trim(r ->> 'kapt_code'), '') is not null
    and nullif(trim(r ->> 'name'), '') is not null
  order by r ->> 'kapt_code'
  on conflict (kapt_code) do update
    set name         = excluded.name,
        sigungu_code = excluded.sigungu_code,
        umd_code     = excluded.umd_code,
        umd_name     = excluded.umd_name,
        listed_at    = excluded.listed_at;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.upsert_kapt_list is 'K-apt 단지 목록(시군구 1개분) 저장. 목록에 나온 단지는 listed_at 을 갱신한다.';

-- 기본·상세 정보(단지 여러 개). p_rows 원소:
--   kapt_code, addr, road_addr, is_san, bonbun, bubun, approved_on, households, buildings, hallway_type, parking_spaces, builder
create function public.upsert_kapt_info(p_rows jsonb)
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
-- 4. 단지 매칭 (명세 3절 "단지 연결 규칙")
--   1) 같은 법정동(시군구+읍면동 코드) + 같은 본번·부번(산 번지 구분) → matched_jibun
--      후보가 여러 개면 정규화한 이름이 같은 후보를 고른다. 이름으로도 못 고르면 2)로 넘어간다.
--   2) 같은 법정동 안에서 정규화한 단지명이 같음 → matched_name (후보가 하나로 정해질 때만)
--   3) 둘 다 실패 → unmatched (화면은 단지정보 "정보 없음", 실거래는 정상 표시)
--   이름 정규화: 소문자, "아파트" 삭제, 공백·괄호·구두점 삭제(괄호 안 글자는 남김).
--   "같은 이름" 판단은 이름 변형 집합(complex_name_variants)이 하나라도 겹치는지로 한다. 변형:
--     괄호 안 글자 삭제("신당남산타운(분양)" = "신당남산타운"), 앞의 동 이름 떼기("논현쌍용" = "쌍용"),
--     숫자 뒤 "차·단지" 삭제("주공2" = "월계주공2단지", "현대(6차)" = "중계현대6차").
--   정확히 같은 이름(n1)이 있으면 그 후보를 먼저 고른다.
--   본번 0(블록 지번 "가-" 등)은 1)을 건너뛴다.
-- ---------------------------------------------------------------------------
create function public.normalize_complex_name(p_name text, p_drop_bracketed boolean default false)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select nullif(
    regexp_replace(
      replace(
        lower(case when p_drop_bracketed
                   then regexp_replace(p_name, '[(\[{（][^)\]}）]*[)\]}）]', '', 'g')
                   else p_name end),
        '아파트', ''),
      '[[:space:]()\[\]{}（）<>.,·`''"_~-]', '', 'g'),
    '');
$$;
comment on function public.normalize_complex_name is
  '단지명 비교용 정규화. 소문자·"아파트" 삭제·공백/괄호/구두점 삭제. p_drop_bracketed=true 면 괄호 안 글자도 지운다.';

-- 이름 앞의 법정동 이름을 뗀다. "논현동한화꿈에그린" → "한화꿈에그린", "논현쌍용" → "쌍용" (동 이름: 논현동 → 논현동|논현)
--   p_name 은 normalize_complex_name 결과. 다 떼고 남는 글자가 없으면 null.
create function public.strip_dong_prefix(p_name text, p_umd_name text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_name is null or coalesce(p_umd_name, '') = '' then p_name
    else nullif(
      regexp_replace(
        p_name,
        '^(' || regexp_replace(p_umd_name, '[^가-힣0-9a-zA-Z]', '', 'g') || '|'
             || regexp_replace(regexp_replace(p_umd_name, '[^가-힣0-9a-zA-Z]', '', 'g'), '[0-9]*(동|가|리|읍|면)$', '') || ')',
        ''),
      '')
  end;
$$;
comment on function public.strip_dong_prefix is '단지명(정규화 후) 앞의 법정동 이름을 뗀다. 매칭 3번째 이름 비교용.';

-- 매칭용 이름 변형 집합. 두 단지의 변형이 하나라도 같으면 같은 이름으로 본다.
create function public.complex_name_variants(p_name text, p_umd_name text)
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  with b as (
    select public.normalize_complex_name(p_name) as n1, public.normalize_complex_name(p_name, true) as n2
  ),
  v as (
    select unnest(array[n1, n2, public.strip_dong_prefix(n1, p_umd_name), public.strip_dong_prefix(n2, p_umd_name)]) as x
    from b
  ),
  w as (
    select x from v
    union
    select nullif(regexp_replace(x, '([0-9])(차|단지)', '\1', 'g'), '') from v
  )
  select coalesce(array_agg(x order by x) filter (where x is not null), '{}') from w;
$$;
comment on function public.complex_name_variants is '단지명 비교용 변형 집합(정규화·괄호 안 삭제·동 이름 떼기·숫자 뒤 차/단지 삭제).';

-- 전체 단지를 매번 다시 계산하고, 결과가 바뀐 행만 고친다(규칙을 고치면 다음 실행에 전부 반영).
--   p_force=false 이면 아직 매칭 안 한 단지(pending)가 없을 때 아무것도 하지 않는다(일일 호출용).
create function public.match_complexes(p_force boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  if not p_force and not exists (select 1 from public.complexes where match_status = 'pending') then
    return jsonb_build_object('skipped', true);
  end if;

  drop table if exists pg_temp._c;
  create temp table _c on commit drop as
  select c.id, c.sigungu_code, c.umd_code, c.bonbun, c.bubun, coalesce(c.jibun like '산%', false) as is_san,
         public.normalize_complex_name(c.name) as n1,
         public.complex_name_variants(c.name, c.umd_name) as v
  from public.complexes c;

  drop table if exists pg_temp._k;
  create temp table _k on commit drop as
  select k.kapt_code, k.sigungu_code, k.umd_code, k.bonbun, k.bubun, coalesce(k.is_san, false) as is_san,
         k.info_synced_at,
         public.normalize_complex_name(k.name) as n1,
         public.complex_name_variants(k.name, k.umd_name) as v
  from public.kapt_complexes k;

  drop table if exists pg_temp._m;
  create temp table _m on commit drop as
  with jib as (
    select c.id, k.kapt_code,
           (c.n1 = k.n1) as eq1, (c.v && k.v) as eqv,
           count(*) over (partition by c.id) as n_cand
    from _c c
    join _k k on k.sigungu_code = c.sigungu_code and k.umd_code = c.umd_code
             and k.bonbun = c.bonbun and k.bubun = c.bubun and k.is_san = c.is_san
    where c.bonbun > 0 and k.info_synced_at is not null
  ),
  jib_pick as (
    select distinct on (id) id, kapt_code
    from jib
    where n_cand = 1 or eq1 or eqv
    order by id, eq1 desc, eqv desc, kapt_code
  ),
  -- 이름 단계는 후보가 하나로 정해질 때만 연결한다(정확히 같은 이름이 1개, 또는 그런 이름은 없고 변형이 겹치는 후보가 1개).
  -- 같은 동에 같은 이름 단지가 여럿이면 어느 쪽인지 알 수 없으므로 unmatched (QA 경미 2, 2026-12-01).
  nm as (
    select c.id, k.kapt_code, (c.n1 = k.n1) as eq1,
           count(*) over (partition by c.id) as n_cand,
           count(*) filter (where c.n1 = k.n1) over (partition by c.id) as n_eq1
    from _c c
    join _k k on k.sigungu_code = c.sigungu_code and k.umd_code = c.umd_code
             and k.v && c.v
    where not exists (select 1 from jib_pick j where j.id = c.id)
  ),
  nm_pick as (
    select id, kapt_code
    from nm
    where (eq1 and n_eq1 = 1) or (n_eq1 = 0 and n_cand = 1)
  )
  select id, kapt_code, 'matched_jibun'::text as status from jib_pick
  union all
  select id, kapt_code, 'matched_name' from nm_pick;

  with target as (
    select c.id,
           m.kapt_code,
           coalesce(m.status, 'unmatched') as status,
           k.approved_on, k.households, k.buildings, k.hallway_type, k.parking_spaces, k.builder,
           k.info_synced_at
    from _c c
    left join _m m on m.id = c.id
    left join public.kapt_complexes k on k.kapt_code = m.kapt_code
  )
  update public.complexes c
  set kapt_code      = t.kapt_code,
      match_status   = t.status,
      approved_on    = t.approved_on,
      households     = t.households,
      buildings      = t.buildings,
      hallway_type   = t.hallway_type,
      parking_spaces = t.parking_spaces,
      builder        = t.builder,
      kapt_synced_at = t.info_synced_at
  from target t
  where c.id = t.id
    and (c.kapt_code, c.match_status, c.approved_on, c.households, c.buildings, c.hallway_type,
         c.parking_spaces, c.builder, c.kapt_synced_at)
        is distinct from
        (t.kapt_code, t.status, t.approved_on, t.households, t.buildings, t.hallway_type,
         t.parking_spaces, t.builder, t.info_synced_at);
  get diagnostics v_changed = row_count;

  return (
    select jsonb_build_object(
      'changed', v_changed,
      'total', count(*),
      'matched_jibun', count(*) filter (where match_status = 'matched_jibun'),
      'matched_name', count(*) filter (where match_status = 'matched_name'),
      'unmatched', count(*) filter (where match_status = 'unmatched'))
    from public.complexes
  );
end;
$$;
comment on function public.match_complexes is
  'aptSeq↔kaptCode 매칭(법정동+본번·부번 → 정규화 단지명 → unmatched)과 K-apt 값 복사. 전체 재계산, 바뀐 행만 갱신.';

-- ---------------------------------------------------------------------------
-- 5. 좌표 변환 (카카오 로컬 주소검색, 단지당 1회)
--   대상: 좌표가 없고, 아직 시도하지 않았거나 / 실패 후 30일이 지났거나 / 실패 후 K-apt 주소가 새로 생긴 단지
-- ---------------------------------------------------------------------------
create function public.complexes_to_geocode(p_limit integer default 1000)
returns table (
  id           integer,
  sigungu_code text,
  sido_name    text,
  sigungu_name text,
  umd_name     text,
  jibun        text,
  bonbun       smallint,
  road_addr    text,
  kapt_addr    text
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.sigungu_code, s.sido_name, s.sigungu_name, c.umd_name, c.jibun, c.bonbun,
         k.road_addr, k.addr
  from public.complexes c
  join public.sigungu_codes s on s.code = c.sigungu_code
  left join public.kapt_complexes k on k.kapt_code = c.kapt_code
  where c.lat is null
    and (c.geocoded_at is null
         or c.geocoded_at < now() - interval '30 days'
         or (k.info_synced_at is not null and k.info_synced_at > c.geocoded_at))
  order by c.geocoded_at nulls first, c.id
  limit greatest(p_limit, 0);
$$;
comment on function public.complexes_to_geocode is '좌표 변환 대상 단지와 주소 후보(실거래 지번, K-apt 도로명·지번).';

-- p_rows 원소: id, lat, lng (못 찾으면 lat·lng 생략 → 시도 시각만 기록)
create function public.save_geocodes(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'save_geocodes: p_rows must be a json array' using errcode = '22023';
  end if;

  update public.complexes c
  set lat         = coalesce((r ->> 'lat')::double precision, c.lat),
      lng         = coalesce((r ->> 'lng')::double precision, c.lng),
      geocoded_at = now()
  from jsonb_array_elements(p_rows) as r
  where c.id = (r ->> 'id')::integer
    and ((r ->> 'lat') is null) = ((r ->> 'lng') is null);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.save_geocodes is '좌표 변환 결과 저장. 실패 건도 geocoded_at 을 남겨 매일 다시 부르지 않게 한다.';

-- ---------------------------------------------------------------------------
-- 권한: service_role 전용
-- ---------------------------------------------------------------------------
revoke all on function public.upsert_kapt_list(text, jsonb) from public, anon, authenticated;
revoke all on function public.upsert_kapt_info(jsonb) from public, anon, authenticated;
revoke all on function public.match_complexes(boolean) from public, anon, authenticated;
revoke all on function public.strip_dong_prefix(text, text) from public, anon, authenticated;
revoke all on function public.complex_name_variants(text, text) from public, anon, authenticated;
revoke all on function public.complexes_to_geocode(integer) from public, anon, authenticated;
revoke all on function public.save_geocodes(jsonb) from public, anon, authenticated;
grant execute on function public.upsert_kapt_list(text, jsonb) to service_role;
grant execute on function public.upsert_kapt_info(jsonb) to service_role;
grant execute on function public.match_complexes(boolean) to service_role;
grant execute on function public.complexes_to_geocode(integer) to service_role;
grant execute on function public.save_geocodes(jsonb) to service_role;

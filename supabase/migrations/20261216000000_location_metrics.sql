-- 입지 지표 (BANB-113 A1a, 명세 BANB-109 A1) — A1b(학원·병원·대형마트) 칸까지 한 번에 만든다(A1b 는 마이그레이션 없음).
--
-- 단지 좌표(complexes.lat/lng)와 공공데이터 시설 좌표의 직선거리(m, 정수 반올림)와 가장 가까운 시설·1km 안 개수를 단지당 1행으로 둔다.
-- 원본 시설 목록은 DB에 넣지 않는다. 로컬 스크립트(scripts/location/compute.mjs)가 파일을 받아 계산하고 save_location_metrics 로 저장한다.
--
-- 상태 구분(QA LN-01~05)
--   행 없음                         = 아직 계산 안 함(좌표 없는 단지도 행이 없다 → 화면은 complexes.lat/lng 로 `위치 정보가 없어…` 구분)
--   source_dates 에 묶음 키가 있음   = 그 묶음(station·school·park·store·mart)은 계산함
--     · 이름·거리 null = 3km 안에 없음 / 개수는 0 이상
--   source_dates 에 묶음 키가 없음   = 그 묶음은 아직 계산 안 함 → 칸은 모두 null(아래 check 로 강제)
--   예: A1a 적재 뒤 A1b 전에는 store·mart 키가 없으므로 academies_1km = null 은 "계산 전"이고, 화면은 그 줄을 숨긴다.
--
-- 권한: 읽기는 complexes 와 같은 공개 읽기(anon·authenticated select, RLS public read). 쓰기는 service_role(저장 함수)만.
-- 용량: 18,800단지 × 약 150B ≈ 3MB [추정].

create table public.complex_location_metrics (
  complex_id            integer primary key references public.complexes (id) on delete cascade,
  -- 역(묶음 station): 같은 역 다른 노선은 이름+100m 로 묶은 1곳
  station_name          text,
  station_lines         text[],
  station_distance_m    integer check (station_distance_m between 0 and 3000),
  stations_1km          smallint check (stations_1km >= 0),
  -- 학교(묶음 school): 운영 중인 초·중학교
  elementary_name       text,
  elementary_distance_m integer check (elementary_distance_m between 0 and 3000),
  middle_name           text,
  middle_distance_m     integer check (middle_distance_m between 0 and 3000),
  -- 공원(묶음 park): 면적 1만㎡ 이상
  park_name             text,
  park_distance_m       integer check (park_distance_m between 0 and 3000),
  -- 상가정보(묶음 store, A1b): 1km 안 학원·병원·의원 수
  academies_1km         smallint check (academies_1km >= 0),
  hospitals_1km         smallint check (hospitals_1km >= 0),
  -- 대형마트(묶음 mart, A1b)
  mart_name             text,
  mart_distance_m       integer check (mart_distance_m between 0 and 3000),
  -- 묶음별 원본 기준일 {"station":"2026-06-18","school":"2026-10-01","park":"2026-11-29",(A1b) "store":…,"mart":…}
  source_dates          jsonb not null default '{}'::jsonb check (jsonb_typeof(source_dates) = 'object'),
  computed_at           timestamptz not null default now(),

  -- 이름과 거리는 같이 있거나 같이 없다(3km 안에 없음·계산 전)
  constraint clm_station_pair check ((station_name is null) = (station_distance_m is null) and (station_name is null) = (station_lines is null)),
  constraint clm_elementary_pair check ((elementary_name is null) = (elementary_distance_m is null)),
  constraint clm_middle_pair check ((middle_name is null) = (middle_distance_m is null)),
  constraint clm_park_pair check ((park_name is null) = (park_distance_m is null)),
  constraint clm_mart_pair check ((mart_name is null) = (mart_distance_m is null)),
  -- 계산한 묶음은 개수가 있고, 계산 전 묶음은 칸이 모두 비어 있다
  constraint clm_station_state check (case when source_dates ? 'station' then stations_1km is not null
                                           else stations_1km is null and station_name is null end),
  constraint clm_school_state check (source_dates ? 'school' or (elementary_name is null and middle_name is null)),
  constraint clm_park_state check (source_dates ? 'park' or park_name is null),
  constraint clm_store_state check (case when source_dates ? 'store' then academies_1km is not null and hospitals_1km is not null
                                         else academies_1km is null and hospitals_1km is null end),
  constraint clm_mart_state check (source_dates ? 'mart' or mart_name is null)
);

comment on table public.complex_location_metrics is
  '단지별 입지 지표(직선거리 m·가장 가까운 시설·1km 안 개수). 행 없음 = 계산 전. source_dates 의 키 = 계산한 묶음, 그 묶음의 이름·거리 null = 3km 안에 없음. BANB-113/114';
comment on column public.complex_location_metrics.station_lines is '묶은 역의 노선 표시 이름(1~9호선 번호순 → 그 밖 가나다순)';
comment on column public.complex_location_metrics.stations_1km is '1km 안 역 수(같은 역 다른 노선은 1곳). 계산 전 null';
comment on column public.complex_location_metrics.academies_1km is '1km 안 학원 수(입시·교과·외국어, A1b). 계산 전 null, 0 = 계산함·없음';
comment on column public.complex_location_metrics.hospitals_1km is '1km 안 병원·의원 수(A1b). 계산 전 null, 0 = 계산함·없음';
comment on column public.complex_location_metrics.source_dates is '묶음(station·school·park·store·mart)별 원본 기준일. 키가 있으면 그 묶음은 계산함';

alter table public.complex_location_metrics enable row level security;
revoke all on public.complex_location_metrics from anon, authenticated;
grant select on public.complex_location_metrics to anon, authenticated;
create policy "public read" on public.complex_location_metrics for select to anon, authenticated using (true);
grant select on public.complex_location_metrics to service_role;

-- ---------------------------------------------------------------------------
-- 저장: p_rows = [{complex_id, station_name, station_lines, …}] 중 p_groups 묶음 칸만 덮어쓴다.
--   다른 묶음 칸·source_dates 키는 그대로 둔다(A1a 를 다시 돌려도 A1b 값이 지워지지 않음).
--   p_dates = {"station":"YYYY-MM-DD", …} — p_groups 의 키만 source_dates 에 합친다.
--   행이 없으면 만든다(재실행해도 단지당 1행). 고친 행 수를 돌려준다.
-- ---------------------------------------------------------------------------
create function public.save_location_metrics(p_rows jsonb, p_groups text[], p_dates jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_station boolean := 'station' = any (p_groups);
  v_school boolean := 'school' = any (p_groups);
  v_park boolean := 'park' = any (p_groups);
  v_store boolean := 'store' = any (p_groups);
  v_mart boolean := 'mart' = any (p_groups);
  v_dates jsonb;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'save_location_metrics: p_rows must be a json array' using errcode = '22023';
  end if;
  if p_groups is null or cardinality(p_groups) = 0
     or not (p_groups <@ array['station', 'school', 'park', 'store', 'mart']) then
    raise exception 'save_location_metrics: p_groups must be a non-empty subset of station/school/park/store/mart' using errcode = '22023';
  end if;
  select coalesce(jsonb_object_agg(g, p_dates -> g), '{}'::jsonb) into v_dates
  from unnest(p_groups) as g;
  if exists (select 1 from jsonb_each(v_dates) d where jsonb_typeof(d.value) is distinct from 'string'
             or (d.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$') then
    raise exception 'save_location_metrics: p_dates needs YYYY-MM-DD for every group' using errcode = '22023';
  end if;

  with src as (
    select (r ->> 'complex_id')::integer as complex_id, r
    from jsonb_array_elements(p_rows) as r
  )
  insert into public.complex_location_metrics as m (
    complex_id, station_name, station_lines, station_distance_m, stations_1km,
    elementary_name, elementary_distance_m, middle_name, middle_distance_m,
    park_name, park_distance_m, academies_1km, hospitals_1km, mart_name, mart_distance_m,
    source_dates, computed_at)
  select s.complex_id,
    case when v_station then s.r ->> 'station_name' end,
    case when v_station and jsonb_typeof(s.r -> 'station_lines') = 'array'
         then array(select jsonb_array_elements_text(s.r -> 'station_lines')) end,
    case when v_station then (s.r ->> 'station_distance_m')::integer end,
    case when v_station then (s.r ->> 'stations_1km')::smallint end,
    case when v_school then s.r ->> 'elementary_name' end,
    case when v_school then (s.r ->> 'elementary_distance_m')::integer end,
    case when v_school then s.r ->> 'middle_name' end,
    case when v_school then (s.r ->> 'middle_distance_m')::integer end,
    case when v_park then s.r ->> 'park_name' end,
    case when v_park then (s.r ->> 'park_distance_m')::integer end,
    case when v_store then (s.r ->> 'academies_1km')::smallint end,
    case when v_store then (s.r ->> 'hospitals_1km')::smallint end,
    case when v_mart then s.r ->> 'mart_name' end,
    case when v_mart then (s.r ->> 'mart_distance_m')::integer end,
    v_dates, now()
  from src s
  on conflict (complex_id) do update set
    station_name          = case when v_station then excluded.station_name else m.station_name end,
    station_lines         = case when v_station then excluded.station_lines else m.station_lines end,
    station_distance_m    = case when v_station then excluded.station_distance_m else m.station_distance_m end,
    stations_1km          = case when v_station then excluded.stations_1km else m.stations_1km end,
    elementary_name       = case when v_school then excluded.elementary_name else m.elementary_name end,
    elementary_distance_m = case when v_school then excluded.elementary_distance_m else m.elementary_distance_m end,
    middle_name           = case when v_school then excluded.middle_name else m.middle_name end,
    middle_distance_m     = case when v_school then excluded.middle_distance_m else m.middle_distance_m end,
    park_name             = case when v_park then excluded.park_name else m.park_name end,
    park_distance_m       = case when v_park then excluded.park_distance_m else m.park_distance_m end,
    academies_1km         = case when v_store then excluded.academies_1km else m.academies_1km end,
    hospitals_1km         = case when v_store then excluded.hospitals_1km else m.hospitals_1km end,
    mart_name             = case when v_mart then excluded.mart_name else m.mart_name end,
    mart_distance_m       = case when v_mart then excluded.mart_distance_m else m.mart_distance_m end,
    source_dates          = m.source_dates || v_dates,
    computed_at           = now();

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
comment on function public.save_location_metrics is
  '입지 지표 저장(p_groups 묶음 칸만 덮어씀, 행 없으면 생성). service_role 전용. BANB-113';

revoke all on function public.save_location_metrics(jsonb, text[], jsonb) from public, anon, authenticated;
grant execute on function public.save_location_metrics(jsonb, text[], jsonb) to service_role;

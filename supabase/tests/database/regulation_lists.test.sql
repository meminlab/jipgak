-- 토지거래허가구역 목록 region.land_permit_sigungu (BANB-105, QA tc-regulation-layer-v1 P-D02~D04, Q4)
-- 앱은 형식이 틀린 묶음을 무시하고 경고만 남긴다. 여기서 형식(from·to 날짜, from ≤ to, codes 배열)을 막는다.
begin;
select plan(8);

select is(
  (select count(*)::int from public.policy_rules where key = 'region.land_permit_sigungu' and region_scope = 'all'),
  1,
  'region.land_permit_sigungu: region_scope all 1행'
);

select is(
  (select jsonb_array_length(value -> 'zones') from public.policy_rules where key = 'region.land_permit_sigungu'),
  2,
  '묶음 2개(A 국토부 · B 경기도)'
);

select ok(
  (select bool_and(
            jsonb_typeof(z -> 'codes') = 'array' and jsonb_array_length(z -> 'codes') > 0
            and (z ->> 'from') ~ '^\d{4}-\d{2}-\d{2}$' and (z ->> 'to') ~ '^\d{4}-\d{2}-\d{2}$'
            and (z ->> 'from')::date <= (z ->> 'to')::date
            and coalesce(z ->> 'name', '') <> '' and coalesce(z ->> 'designator', '') <> '' and (z ->> 'source_url') like 'https://%')
     from public.policy_rules, jsonb_array_elements(value -> 'zones') z
    where key = 'region.land_permit_sigungu'),
  '모든 묶음: codes 배열, from·to YYYY-MM-DD 이고 from ≤ to, name·designator·source_url 있음(Q4)'
);

select is(
  (select array_agg(array[jsonb_array_length(z -> 'codes')::text, z ->> 'from', z ->> 'to', z ->> 'designator'] order by z ->> 'from')
     from public.policy_rules, jsonb_array_elements(value -> 'zones') z
    where key = 'region.land_permit_sigungu'),
  array[array['37', '2025-10-20', '2026-12-31', '국토교통부'], array['3', '2026-07-05', '2027-12-31', '경기도']],
  'A 37곳 2025-10-20~2026-12-31 국토교통부 / B 3곳 2026-07-05~2027-12-31 경기도(P-D02)'
);

select is(
  (select array_agg(c order by c)
     from public.policy_rules, jsonb_array_elements(value -> 'zones') z, jsonb_array_elements_text(z -> 'codes') c
    where key = 'region.land_permit_sigungu' and z ->> 'designator' = '경기도'),
  array['41310', '41463', '41597'],
  'B 묶음 = 구리·용인 기흥·화성 동탄'
);

-- P-D03: 2026-12-03 기준 규제 40곳 = 토허(A∪B) 40곳
select set_eq(
  $$ select distinct c from public.policy_rules, jsonb_array_elements(value -> 'zones') z, jsonb_array_elements_text(z -> 'codes') c
      where key = 'region.land_permit_sigungu' $$,
  $$ select c from public.policy_rules, jsonb_array_elements_text(value -> 'codes') c where key = 'region.regulated_sigungu' $$,
  '규제지역 40곳 = 토허(A∪B) 40곳'
);

-- P-D04: A·B 코드가 모두 수집 대상 현행 시군구
select is(
  (select count(*)::int
     from public.policy_rules, jsonb_array_elements(value -> 'zones') z, jsonb_array_elements_text(z -> 'codes') c
    where key = 'region.land_permit_sigungu'
      and not exists (select 1 from public.sigungu_codes s where s.code = c and s.is_collected and s.is_active)),
  0,
  '토허 코드 전부 sigungu_codes 수집 대상(is_collected·is_active)'
);

select is(
  (select count(*)::int
     from public.policy_rules, jsonb_array_elements_text(value -> 'codes') c
    where key = 'region.regulated_sigungu'
      and not exists (select 1 from public.sigungu_codes s where s.code = c and s.is_collected and s.is_active)),
  0,
  '규제지역 코드 전부 sigungu_codes 수집 대상(is_collected·is_active)'
);

select * from finish();
rollback;

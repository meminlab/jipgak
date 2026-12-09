-- policy_rules 초기값(BANB-65) 확인. 값 자체는 단위 테스트(src/lib/calc/engine.test.ts)가 QA 손계산으로 검증한다.
-- BANB-90: dsr.existing_loan(기존 대출 DSR 환산, 확인일 2026-12-03, verified=false) 1행 추가.
-- BANB-105: region.regulated_sigungu 에 동탄구(41597) 추가·pending 비움·확인일 2026-12-03, region.land_permit_sigungu 1행 추가.
--   토허 목록 형식·코드 검사는 regulation_lists.test.sql.
-- BANB-128: recommend.scoring(추천 점수 설정, verified=false, checked_on 없음 → 규제 기준일에 영향 없음) 1행 추가.
-- BANB-148: tax.acquisition.second_house(1주택 보유하며 추가 구입 취득세, regulated 8% / all 일반세율, 확인일 2026-12-09, verified=false) 2행 추가.
begin;
select plan(8);

select is(
  (select count(distinct key)::int from public.policy_rules),
  20,
  '설정 key 20종(시드 16 + dsr.existing_loan + region.land_permit_sigungu + recommend.scoring + tax.acquisition.second_house)'
);

select is(
  (select count(*)::int from public.policy_rules where source_url is null and verified),
  1,
  '출처 URL 없이 verified=true 인 행은 반영비율(기획 결정 Q9) 1개뿐'
);

select ok(
  (select bool_and(checked_on = case
            when key in ('dsr.existing_loan', 'region.regulated_sigungu', 'region.land_permit_sigungu') then date '2026-12-03'
            when key = 'tax.acquisition.second_house' then date '2026-12-09'
            else date '2026-11-19' end)
     from public.policy_rules where key <> 'recommend.scoring'),
  '시드 행은 확인일 2026-11-19, dsr.existing_loan·규제지역·토허 목록은 2026-12-03, second_house 는 2026-12-09'
);

select ok(
  (select value -> 'codes' ? '11680' from public.policy_rules where key = 'region.regulated_sigungu'),
  '규제지역 목록에 강남구(11680) 포함'
);

select is(
  (select array[jsonb_array_length(value -> 'codes'), (value -> 'codes' ? '41597')::int, coalesce(jsonb_array_length(value -> 'pending'), 0)]
     from public.policy_rules where key = 'region.regulated_sigungu'),
  array[40, 1, 0],
  '규제지역 40곳: 화성 동탄구(41597) 포함, pending 비움(QA P-D01)'
);

select is(
  (select count(*)::int from (
     select c from public.policy_rules, jsonb_array_elements_text(value -> 'codes') c
      where key = 'region.regulated_sigungu' group by c having count(*) > 1) d),
  0,
  '규제지역 코드 중복 없음'
);

select is(
  (select array_agg(key || '/' || region_scope order by key, region_scope) from public.policy_rules where not verified),
  array[
    'dsr.existing_loan/all', 'dsr.stress_rate/all', 'fee.legal_registration/all', 'loan.default_interest_rate/all',
    'ltv.multi_house/all', 'ltv.multi_house/capital', 'recommend.scoring/all', 'region.land_permit_sigungu/all', 'region.regulated_sigungu/all',
    'tax.acquisition.multi_owner/all', 'tax.acquisition.multi_owner/regulated',
    'tax.acquisition.second_house/all', 'tax.acquisition.second_house/regulated', 'tax.first_time_relief/all'
  ],
  'verified=false: ⚠️ 항목 + 추정 설정값 + 기존 대출 환산(마통 이자 기준·분할상환 신용대출 [추정]) + 규제·토허 목록(고시 원문 미확인) + 추가 구입 취득세 목록'
);

set local role anon;
select is((select count(*)::int from public.policy_rules), 26, 'anon 도 설정값 26행을 읽을 수 있음');
reset role;

select * from finish();
rollback;

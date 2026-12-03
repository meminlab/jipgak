-- 규제 목록 정리 (BANB-105 R1, 명세 BANB-102 G2) — 데이터만 바꾼다. 스키마 변경 없음.
--
-- 1) region.regulated_sigungu: 화성 동탄구(41597, 2026-07-01 규제지역 지정)를 codes 에 넣고 pending 을 비운다.
--    지금까지 동탄 단지는 대출 계산에서 비규제(LTV 70%)로 잡혔다. 고시 원문 확인 전이라 verified=false 그대로.
-- 2) region.land_permit_sigungu(신규): 토지거래허가구역(아파트) 시군구 목록. 지정 묶음(zones)별 기간·지정 주체·출처.
--    판정(오늘 = KST): from ≤ 오늘 ≤ to → 지정 중 / 오늘 > to → 확인 중(목록 미갱신) / 오늘 < from → 표시 안 함.
--    A 묶음(국토부, ~2026-12-31) 연장 여부는 2026-12-03 기준 발표 전. 기획이 고시를 확인하면 이 행을 고친다.
--    출처는 언론 2차 출처(고시 원문 미확인)라 verified=false.
--
-- 아래 $seed$ … $seed$ JSON 은 단위 테스트(src/lib/calc/__fixtures__/seedPolicy.ts)가 그대로 읽는다.
-- 같은 key·region_scope·effective_from 행이 있으면 값을 바꾸고, 없으면 넣는다.

with x as (
  select key, region_scope, value, effective_from, effective_to, source_url, checked_on, verified, note
  from jsonb_to_recordset($seed$
[
  {
    "key": "region.regulated_sigungu", "region_scope": "all",
    "value": {
      "codes": [
        "11110","11140","11170","11200","11215","11230","11260","11290","11305","11320","11350","11380","11410",
        "11440","11470","11500","11530","11545","11560","11590","11620","11650","11680","11710","11740",
        "41290","41210","41131","41133","41135","41111","41115","41117","41173","41430","41450","41463","41465","41310",
        "41597"
      ],
      "pending": []
    },
    "effective_from": "2026-07-01", "effective_to": null,
    "source_url": "https://www.molit.go.kr/USR/NEWS/m_71/dtl.jsp?id=95092167",
    "checked_on": "2026-12-03", "verified": false,
    "note": "투기과열+조정대상지역(조정지역 = 이 목록). 서울 25개 구 + 경기 12곳(2025-10-16) + 화성 동탄구·용인 기흥구·구리시(2026-07-01) = 40곳. 2차 출처(국토부 공고 원문 미확인)라 verified=false. 동탄구 41597 추가(BANB-105)"
  },
  {
    "key": "region.land_permit_sigungu", "region_scope": "all",
    "value": {
      "zones": [
        {
          "name": "서울 전역·경기 12곳",
          "codes": [
            "11110","11140","11170","11200","11215","11230","11260","11290","11305","11320","11350","11380","11410",
            "11440","11470","11500","11530","11545","11560","11590","11620","11650","11680","11710","11740",
            "41290","41210","41131","41133","41135","41111","41115","41117","41173","41430","41450","41465"
          ],
          "from": "2025-10-20", "to": "2026-12-31",
          "designator": "국토교통부",
          "source_url": "https://www.mt.co.kr/estate/2025/10/15/2025101508131672772"
        },
        {
          "name": "용인 기흥·화성 동탄·구리",
          "codes": ["41463","41597","41310"],
          "from": "2026-07-05", "to": "2027-12-31",
          "designator": "경기도",
          "source_url": "https://m.go.seoul.co.kr/news/2026/06/30/20260630500033"
        }
      ]
    },
    "effective_from": "2025-10-20", "effective_to": null,
    "source_url": "https://www.mt.co.kr/estate/2025/10/15/2025101508131672772",
    "checked_on": "2026-12-03", "verified": false,
    "note": "토지거래허가구역(아파트, 시군구 단위만). A 묶음 국토부 2025-10-20~2026-12-31(연장 여부 발표 전), B 묶음 경기도 2026-07-05~2027-12-31(아파트 한정). 동·구역 단위 지정(서울시 강남3구·용산, 재건축 단지 등)은 넣지 않음. 언론 2차 출처라 verified=false(BANB-105)"
  }
]
$seed$::jsonb) as x(
    key text, region_scope text, value jsonb, effective_from date, effective_to date,
    source_url text, checked_on date, verified boolean, note text
  )
),
upd as (
  update public.policy_rules p
     set value = x.value, effective_to = x.effective_to, source_url = x.source_url,
         checked_on = x.checked_on, verified = x.verified, note = x.note
    from x
   where p.key = x.key and p.region_scope = x.region_scope and p.effective_from = x.effective_from
  returning p.key, p.region_scope, p.effective_from
)
insert into public.policy_rules
  (key, region_scope, value, effective_from, effective_to, source_url, checked_on, verified, note)
select x.key, x.region_scope, x.value, x.effective_from, x.effective_to, x.source_url, x.checked_on, x.verified, x.note
  from x
 where not exists (
   select 1 from upd
    where upd.key = x.key and upd.region_scope = x.region_scope and upd.effective_from = x.effective_from
 );

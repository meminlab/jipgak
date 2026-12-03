-- 전월세 수집·계산 테스트 (BANB-98, QA docs/qa/tc-map-filter-sheet-v1.md F6-M·R·G6·J·D). 실행: npm run db:test (로컬 Supabase 필요)
-- 기대값은 QA 문서의 손계산 그대로다. 오늘 = 2026-12-03(KST), 금액 만원.
begin;
create extension if not exists pgtap with schema extensions;

select plan(66);

-- ---------------------------------------------------------------------------
-- E6-03 원본 컬럼·권한
-- ---------------------------------------------------------------------------
select columns_are('public', 'rent_trades',
  array['area_type_id', 'contract_date', 'deposit', 'monthly_rent', 'contract_kind', 'trade_count'],
  'rent_trades 원본 = 평형 id·계약일·보증금·월세·계약구분(+같은 값 건수)만');
select is((select count(*)::int from pg_indexes where schemaname = 'public' and tablename = 'rent_trades'), 1,
  'rent_trades 인덱스는 중복 방지 유니크 1개뿐');
select is(has_table_privilege('anon', 'public.rent_trades', 'select'), has_table_privilege('anon', 'public.trades_recent', 'select'),
  'anon 읽기 권한 = 매매 원본(trades_recent)과 같음');
select ok(not has_table_privilege('anon', 'public.rent_trades', 'insert'), 'anon 은 rent_trades 쓰기 불가');
select ok(not has_table_privilege('authenticated', 'public.rent_trades', 'update'), 'authenticated 는 rent_trades 쓰기 불가');
select ok((select relrowsecurity from pg_class where oid = 'public.rent_trades'::regclass), 'rent_trades RLS 켜짐');
select ok(not has_function_privilege('anon', 'public.ingest_rent_trades(text, text, jsonb, date)', 'execute'), 'anon 은 ingest_rent_trades 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.refresh_rent_window(date)', 'execute'), 'authenticated 는 refresh_rent_window 실행 불가');
select ok(has_function_privilege('service_role', 'public.ingest_rent_trades(text, text, jsonb, date)', 'execute'), 'service_role 은 ingest_rent_trades 실행 가능');
select is(has_column_privilege('anon', 'public.area_types', 'jeonse_ratio', 'select'),
          has_column_privilege('anon', 'public.area_types', 'latest_price', 'select'), 'area_types 전월세 요약 읽기 권한 = 기존 요약과 같음');

-- ---------------------------------------------------------------------------
-- 계산 함수 (calc_rent_stats) — 표본 R
--   매매(창 안·해제 제외) 100,000 · 90,000 · 110,000 → 중위 100,000
--   전세(갱신 제외) 60,000 · 61,001 · 62,000 · 65,000 → 61,500
--   월세 m1 10,000/250 · m2 20,000/200 · m3 50,000/150 · m4 100,000/50 · m5 120,000/30 (m6 갱신은 입력 전 제외)
-- ---------------------------------------------------------------------------
create temp table r_calc on commit drop as
select * from public.calc_rent_stats(
  array[100000, 90000, 110000], array[60000, 61001, 62000, 65000],
  array[10000, 20000, 50000, 100000, 120000], array[250, 200, 150, 50, 30]);

select is((select sale_median from r_calc), 100000, 'M-01 매매 중위(홀수 3건) 100,000');
select is((select jeonse_price from r_calc), 61500, 'M-02 전세 중위(짝수 4건) 61,500 — 반올림 61,501 아님');
select is((select jeonse_count from r_calc), 4, 'D6-03 전세 건수 4');
select is((select jeonse_ratio from r_calc), 61, '전세가율 61.5 → 61%');
select is((select jeonse_gap from r_calc), 38500, '갭 38,500');
select is((select rent_yield_tenths from r_calc), 33, '월세수익률 중위 3.333… → 3.3%');
select is((select rent_count from r_calc), 3, 'M-09/D6-02 월세 건수 = 계산에 쓴 3건(m4 = 0, m5 음수 제외)');

select is(public.median_floor(array[100000, 100001]), 100000, 'M-03 짝수 2건 100,000.5 → 100,000');
select is((select jeonse_price from public.calc_rent_stats(array[100000], array[70000], null, null)), 70000, 'M-04 전세 1건이어도 계산');
select is((select rent_yield_tenths from public.calc_rent_stats(array[100000, 90000, 110000], null,
  array[10000, 20000, 50000, 100000, 120000, 30000], array[250, 200, 150, 50, 30, 175])), 31,
  'M-10 월세 4건 3.0·3.0·3.333·3.6 → 가운데 평균 3.1666… → 3.1%');

-- F6-R 비율·내림 (매매 100,000)
select is((select jeonse_ratio from public.calc_rent_stats(array[100000], array[60000], null, null)), 60, 'R-01 60,000 → 60%');
select is((select jeonse_ratio from public.calc_rent_stats(array[100000], array[59999], null, null)), 59, 'R-02 59,999 → 59%');
select is((select jeonse_ratio from public.calc_rent_stats(array[100000], array[58000], null, null)), 58, 'R-03 58,000 → 58%(부동소수 57 아님)');
select is((select jeonse_ratio from public.calc_rent_stats(array[100000], array[57000], null, null)), 57, 'R-04 57,000 → 57%');
select is((select jeonse_ratio from public.calc_rent_stats(array[100000], array[70000], null, null)), 70, 'R-05 70,000 → 70%');
select is((select jeonse_ratio from public.calc_rent_stats(array[100000], array[105000], null, null)), 105, 'R-06 105,000 → 105%');
select is((select rent_yield_tenths from public.calc_rent_stats(array[100000], null, array[20000], array[200])), 30, 'R-07 20,000/200 → 3.0%');
select is((select rent_yield_tenths from public.calc_rent_stats(array[100000], null, array[20000], array[199])), 29, 'R-08 20,000/199 → 2.985 → 2.9%(반올림 3.0 아님)');
select is((select rent_yield_tenths from public.calc_rent_stats(array[100000], null, array[0], array[500])), 60, 'R-09 0/500 → 6.0%');
select is((select rent_yield_tenths from public.calc_rent_stats(array[100000], null, array[50000], array[150])), 36, 'R-12 50,000/150 → 3.6%(3.5 아님)');

-- F6-G 갭
select is((select jeonse_gap from public.calc_rent_stats(array[100000], array[100000], null, null)), 0, 'G6-02 매매 = 전세 → 갭 0');
select is((select jeonse_gap from public.calc_rent_stats(array[100000], array[105000], null, null)), -5000, 'G6-03 마이너스 갭 −5,000');

-- F6-J 미확인
select is((select row(jeonse_price, jeonse_count, jeonse_ratio, jeonse_gap, rent_yield_tenths, rent_count)::text
           from public.calc_rent_stats(null, array[60000, 62000, 64000], array[10000], array[100])),
  row(62000, 3, null::int, null::int, null::int, null::int)::text,
  'J-03 매매 0건: 전세가는 있지만 전세가율·갭·월세수익률 모두 미확인');
select is((select row(jeonse_price, jeonse_ratio, rent_yield_tenths, rent_count)::text
           from public.calc_rent_stats(array[100000], null, array[20000], array[200])),
  row(null::int, null::int, 30, 1)::text, 'J-04 전세 0건: 전세 묶음 미확인, 월세수익률은 계산');
select is((select row(jeonse_ratio, rent_yield_tenths, rent_count)::text
           from public.calc_rent_stats(array[100000], array[60000], array[100000, 120000], array[50, 30])),
  row(60, null::int, null::int)::text, 'J-05 월세가 모두 매매가 이하 보증금으로 빠지면 월세수익률만 미확인');

-- ---------------------------------------------------------------------------
-- 적재(ingest_rent_trades) + 평형 요약 — 표본 R 를 실제 원본으로
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, umd_name, bonbun, bubun)
values ('11680-R001', '전월세표본', '11680', '10300', '개포동', 1, 0),
       ('11680-R002', '매매없음', '11680', '10300', '개포동', 2, 0);
insert into public.area_types (complex_id, exclusive_area)
select id, 84.97 from public.complexes where apt_seq = '11680-R001'
union all select id, 59.99 from public.complexes where apt_seq = '11680-R001'
union all select id, 84.97 from public.complexes where apt_seq = '11680-R002';

create temp table r_ids on commit drop as
select c.apt_seq, a.exclusive_area, a.id
from public.area_types a join public.complexes c on c.id = a.complex_id
where c.apt_seq in ('11680-R001', '11680-R002');

-- 매매: 창 안 3건 + 해제 1건 + 경계일(2026-06-03) 1건 + 오늘 이후 1건
insert into public.trades_recent (area_type_id, contract_date, price, cancelled_on, floor, dong)
select id, d, p, c, f, null from r_ids, (values
  (date '2026-11-02', 100000, null::date, 1),
  (date '2026-09-10',  90000, null,       2),
  (date '2026-06-04', 110000, null,       3),
  (date '2026-10-01',  50000, date '2026-10-20', 4),
  (date '2026-06-03',  70000, null,       5),
  (date '2026-12-04', 999000, null,       6)) v (d, p, c, f)
where apt_seq = '11680-R001' and exclusive_area = 84.97;

-- 11월 응답(11680, 202611): 전세·월세 + 매칭 안 되는 행
select is(
  (public.ingest_rent_trades('11680', '202611', '[
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-05","deposit":60000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-06","deposit":61001,"monthly_rent":0,"contract_kind":0,"contract_type_raw":""},
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-07","deposit":40000,"monthly_rent":0,"contract_kind":2,"contract_type_raw":"갱신"},
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-08","deposit":10000,"monthly_rent":250,"contract_kind":1,"contract_type_raw":"신규"},
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-08","deposit":10000,"monthly_rent":100,"contract_kind":2,"contract_type_raw":"갱신"},
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-09","deposit":100000,"monthly_rent":50,"contract_kind":1,"contract_type_raw":"신규"},
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-09","deposit":120000,"monthly_rent":30,"contract_kind":9,"contract_type_raw":"갱신(묵시)"},
    {"apt_seq":"11680-R001","exclusive_area":33.00,"contract_date":"2026-11-10","deposit":30000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
    {"apt_seq":"11680-NONE","exclusive_area":84.97,"contract_date":"2026-11-10","deposit":30000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
    {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-11-11","deposit":0,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"}
  ]'::jsonb, date '2026-12-03')
   - 'kind_other_values' - 'upserted' - 'deleted' - 'stats_changed'),
  '{"rows":9,"matched":7,"unmatched_complex":1,"unmatched_area":1,"before_keep":0,"jeonse":5,"wolse":4,
    "kind_blank":1,"kind_new":5,"kind_renewal":2,"kind_other":1}'::jsonb,
  'E6-04 매칭률·계약구분 분포 보고(보증금·월세 0 행은 버림, 평형 없는 면적·없는 단지는 매칭 실패)');

-- 10월 응답: 나머지 전세 2건 + 월세 2건 / 6월 응답: 창 경계일(06-03) 전세 1건 + 매매 없는 단지 06-04 전세 1건
select public.ingest_rent_trades('11680', '202610', '[
  {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-10-05","deposit":62000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
  {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-10-06","deposit":65000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
  {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-10-07","deposit":20000,"monthly_rent":200,"contract_kind":1,"contract_type_raw":"신규"},
  {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-10-08","deposit":50000,"monthly_rent":150,"contract_kind":0,"contract_type_raw":""}
]'::jsonb, date '2026-12-03');
select public.ingest_rent_trades('11680', '202606', '[
  {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-06-03","deposit":10000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
  {"apt_seq":"11680-R002","exclusive_area":84.97,"contract_date":"2026-06-04","deposit":30000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"}
]'::jsonb, date '2026-12-03');

create temp table r84 on commit drop as select id from r_ids where apt_seq = '11680-R001' and exclusive_area = 84.97;

select is((select row(jeonse_price, jeonse_count, jeonse_ratio, jeonse_gap, rent_yield_tenths, rent_count, rent_stats_on)::text
           from public.area_types where id = (select id from r84)),
  row(61500, 4, 61, 38500, 33, 3, date '2026-12-03')::text,
  '표본 R 원본 → 전세 61,500·4건·61%·갭 38,500·월세 3.3%·3건 (갱신·경계일 06-03·해제·오늘 이후 매매 제외, 계약구분 그 밖은 포함)');
select is((select row(jeonse_price, jeonse_count, jeonse_ratio, rent_yield_tenths)::text
           from public.area_types a join r_ids using (id) where apt_seq = '11680-R002'),
  row(30000, 1, null::int, null::int)::text, 'J-03 매매 없는 평형: 전세가만, 비율·수익률 미확인(06-04 는 창 안)');
select is((select jeonse_price from public.area_types a join r_ids using (id) where apt_seq = '11680-R001' and r_ids.exclusive_area = 59.99),
  null, '전월세가 없는 평형은 값 null(쓰기 없음)');

-- 같은 값 거래 2건 → 1행 trade_count 2, 다시 받으면 건수 덮어씀(누적 아님)
select public.ingest_rent_trades('11680', '202609', '[
  {"apt_seq":"11680-R001","exclusive_area":59.99,"contract_date":"2026-09-01","deposit":50000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
  {"apt_seq":"11680-R001","exclusive_area":59.99,"contract_date":"2026-09-01","deposit":50000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
  {"apt_seq":"11680-R001","exclusive_area":59.99,"contract_date":"2026-09-02","deposit":70000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"}
]'::jsonb, date '2026-12-03');
create temp table r59 on commit drop as select id from r_ids where apt_seq = '11680-R001' and exclusive_area = 59.99;
select is((select trade_count from public.rent_trades where area_type_id = (select id from r59) and deposit = 50000), 2::smallint,
  '같은 값 거래 2건 = 1행 trade_count 2');
select is((select row(jeonse_price, jeonse_count)::text from public.area_types where id = (select id from r59)),
  row(50000, 3)::text, '건수만큼 펼쳐 중위 계산: 50,000·50,000·70,000 → 50,000, 3건');

-- 일일 재조회: 같은 응답이면 아무것도 쓰지 않음(E6-09)
update public.area_types set rent_stats_on = date '2026-12-01' where id = (select id from r59);
select is(
  (select jsonb_build_object('u', j -> 'upserted', 'd', j -> 'deleted', 's', j -> 'stats_changed')
   from public.ingest_rent_trades('11680', '202609', '[
     {"apt_seq":"11680-R001","exclusive_area":59.99,"contract_date":"2026-09-01","deposit":50000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
     {"apt_seq":"11680-R001","exclusive_area":59.99,"contract_date":"2026-09-01","deposit":50000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"},
     {"apt_seq":"11680-R001","exclusive_area":59.99,"contract_date":"2026-09-02","deposit":70000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"}
   ]'::jsonb, date '2026-12-04') as j),
  '{"u":0,"d":0,"s":0}'::jsonb, 'E6-09 같은 응답 재조회: upsert 0·삭제 0·요약 쓰기 0');
select is((select rent_stats_on from public.area_types where id = (select id from r59)), date '2026-12-01',
  'E6-09 바뀌지 않은 평형의 기준일 그대로');

-- 정정: 같은 키 건수 줄어듦 + 응답에서 사라진 행 삭제
select is(
  (select jsonb_build_object('u', j -> 'upserted', 'd', j -> 'deleted')
   from public.ingest_rent_trades('11680', '202609', '[
     {"apt_seq":"11680-R001","exclusive_area":59.99,"contract_date":"2026-09-01","deposit":50000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"}
   ]'::jsonb, date '2026-12-04') as j),
  '{"u":1,"d":1}'::jsonb, '다시 받은 달: 건수 2→1 덮어쓰기 1, 응답에서 사라진 70,000 행 삭제 1');
select is((select row(jeonse_price, jeonse_count, rent_stats_on)::text from public.area_types where id = (select id from r59)),
  row(50000, 1, date '2026-12-04')::text, '정정 뒤 요약 다시 계산·기준일 갱신');
select is((select count(*)::int from public.rent_trades where area_type_id = (select id from r84)), 12,
  '9월 정정이 같은 단지의 다른 평형·다른 달(6·10·11월) 행을 지우지 않음');

-- 보관 시작일 전 거래는 넣지 않음
select is((public.ingest_rent_trades('11680', '202605', '[
  {"apt_seq":"11680-R001","exclusive_area":84.97,"contract_date":"2026-05-31","deposit":60000,"monthly_rent":0,"contract_kind":1,"contract_type_raw":"신규"}
]'::jsonb, date '2026-12-03') ->> 'before_keep')::int, 1, '보관 시작일(2026-06-01) 전 거래는 넣지 않고 센다');
select is((select count(*)::int from public.rent_trades where contract_date < date '2026-06-01'), 0, '5월 행 없음');

select throws_ok($$select public.ingest_rent_trades('11680', '2026-11', '[]'::jsonb)$$, '22023', null, '월 형식이 틀리면 오류');
select throws_ok($$select public.ingest_rent_trades('11680', '202611', '{}'::jsonb)$$, '22023', null, '배열이 아니면 오류');

-- ---------------------------------------------------------------------------
-- R-11 매매만 새로 들어와도 다시 계산 (ingest_trades → refresh_area_type_summary)
-- ---------------------------------------------------------------------------
select public.ingest_trades('11680', '[
  {"apt_seq":"11680-R001","apt_name":"전월세표본","exclusive_area":84.97,"contract_date":"2026-11-20","price":120000,"floor":7},
  {"apt_seq":"11680-R001","apt_name":"전월세표본","exclusive_area":84.97,"contract_date":"2026-11-21","price":130000,"floor":8}
]'::jsonb, date '2026-12-03');
-- 매매 5건 90,000·100,000·110,000·120,000·130,000 → 중위 110,000
select is((select row(jeonse_ratio, jeonse_gap)::text from public.area_types where id = (select id from r84)),
  row(55, 48500)::text, 'R-11 매매만 바뀌어도 전세가율 61,500/110,000 = 55%·갭 48,500 으로 다시 계산');
-- 월세 m1 10,000/250 → 3,000/100,000 = 3.0 / m2 20,000/200 → 2,400/90,000 = 2.666 / m3 50,000/150 → 1,800/60,000 = 3.0
-- m4 100,000/50 → 600/10,000 = 6.0 (이제 매매가 > 보증금) / m5 120,000 은 여전히 제외 → 2.666·3.0·3.0·6.0 → (3.0+3.0)/2 = 3.0
select is((select row(rent_yield_tenths, rent_count)::text from public.area_types where id = (select id from r84)),
  row(30, 4)::text, 'R-11 월세수익률도 다시 계산(매매가가 오르며 m4 가 들어옴)');

-- ---------------------------------------------------------------------------
-- 창 경계 (M-11·M-12) — refresh_area_type_rent_stats 에 오늘을 주입
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, umd_name, bonbun, bubun)
values ('11680-W001', '경계', '11680', '10300', '개포동', 3, 0);
insert into public.area_types (complex_id, exclusive_area) select id, 84.00 from public.complexes where apt_seq = '11680-W001';
create temp table w on commit drop as
select a.id from public.area_types a join public.complexes c on c.id = a.complex_id where c.apt_seq = '11680-W001';
insert into public.trades_recent (area_type_id, contract_date, price, floor)
select id, date '2026-08-01', 100000, 1 from w;
insert into public.rent_trades (area_type_id, contract_date, deposit, monthly_rent, contract_kind)
select id, d, dep, 0, 1 from w, (values (date '2026-02-28', 10000), (date '2026-03-01', 20000), (date '2026-08-31', 30000), (date '2026-09-01', 99000)) v (d, dep);

select public.refresh_area_type_rent_stats(array(select id from w), date '2026-08-31');
select is((select row(jeonse_price, jeonse_count)::text from public.area_types where id = (select id from w)),
  row(25000, 2)::text, 'M-12 오늘 2026-08-31: 경계일 02-28 제외·03-01 포함, 오늘 이후(09-01) 제외 → 20,000·30,000 중위 25,000');
select is(public.rent_keep_from(date '2026-08-31'), date '2026-02-01', '보관 시작일 = 이번 달 1일 − 6개월');
select ok(public.rent_keep_from(d) <= (d - interval '6 months')::date,
  'E6-05 보관 시작일은 6개월 창 시작보다 늦지 않음(' || d || ')')
from (values (date '2026-12-03'), (date '2026-08-31'), (date '2026-03-31'), (date '2027-01-01')) v (d);

-- ---------------------------------------------------------------------------
-- 매일: 7개월 지난 원본 삭제 + 창 밀림 재계산 (refresh_rent_window)
-- ---------------------------------------------------------------------------
-- 오늘 2026-12-03: 보관 시작일 2026-06-01. W001 의 2·3월 행은 지워지고 8·9월 행만 남는다.
select is((public.refresh_rent_window(date '2026-12-03') ->> 'keep_from')::date, date '2026-06-01', 'refresh_rent_window 보관 시작일');
select is((select count(*)::int from public.rent_trades where contract_date < date '2026-06-01'), 0, 'E6-05 보관 시작일 전 원본 삭제');
select is((select count(*)::int from public.rent_trades where area_type_id = (select id from r84) and contract_date = date '2026-06-03'), 1,
  'E6-05 보관 시작일 뒤(창 경계일 06-03 포함) 원본은 남음');
select is((select row(jeonse_price, jeonse_count)::text from public.area_types where id = (select id from w)),
  row(64500, 2)::text, '창이 밀려 다시 계산: 오늘 2026-12-03 창 안 30,000·99,000 → 64,500');

-- 하루 뒤로 창이 밀리면 경계일 06-03 은 이미 빠져 있고, 06-04 가 빠진다(R002)
select public.refresh_rent_window(date '2026-12-04');
select is((select row(jeonse_price, jeonse_count)::text from public.area_types a join r_ids using (id) where apt_seq = '11680-R002'),
  row(null::int, null::int)::text, '창 밖으로 나간 평형은 값이 null 로 돌아감(원본은 7개월 보관이라 남음)');
select is((select count(*)::int from public.rent_trades r join r_ids i on i.id = r.area_type_id where i.apt_seq = '11680-R002'), 1,
  '06-04 원본은 보관 기간 안이라 남음');

-- 한 달 넘게 지나 원본이 모두 빠지면 값도 null
select public.refresh_rent_window(date '2027-06-15');
select is((select count(*)::int from public.area_types where jeonse_count is not null or rent_count is not null), 0,
  '원본·창이 모두 비면 모든 평형 값 null');

-- ---------------------------------------------------------------------------
-- 마이너스 갭 저장값
-- ---------------------------------------------------------------------------
insert into public.rent_trades (area_type_id, contract_date, deposit, monthly_rent, contract_kind)
select id, date '2027-06-01', 105000, 0, 1 from w;
insert into public.trades_recent (area_type_id, contract_date, price, floor)
select id, date '2027-06-02', 100000, 1 from w;
select public.refresh_area_type_rent_stats(array(select id from w), date '2027-06-15');
select is((select row(jeonse_ratio, jeonse_gap)::text from public.area_types where id = (select id from w)),
  row(105, -5000)::text, 'D6-04 마이너스 갭 −5,000 저장(전세가율 105%)');

select * from finish();
rollback;

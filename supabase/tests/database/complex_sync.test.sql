-- 단지 동기화·매칭·좌표 함수 테스트 (BANB-67). 실행: npm run db:test (로컬 Supabase 필요)
begin;
create extension if not exists pgtap with schema extensions;

select plan(62);

-- ---------------------------------------------------------------------------
-- 권한
-- ---------------------------------------------------------------------------
select ok(not has_table_privilege('anon', 'public.kapt_complexes', 'select'), 'anon 은 kapt_complexes 읽기 불가');
select ok(not has_table_privilege('authenticated', 'public.kapt_complexes', 'select'), 'authenticated 는 kapt_complexes 읽기 불가');
select ok(has_table_privilege('service_role', 'public.kapt_complexes', 'select'), 'service_role 은 kapt_complexes 조회 가능(Edge Function)');
select ok(not has_table_privilege('service_role', 'public.kapt_complexes', 'insert'), 'service_role 도 직접 쓰기는 불가(함수로만)');
select ok(not has_function_privilege('anon', 'public.match_complexes(boolean, integer)', 'execute'), 'anon 은 match_complexes 실행 불가');
select ok(not has_function_privilege('authenticated', 'public.save_geocodes(jsonb)', 'execute'), 'authenticated 는 save_geocodes 실행 불가');
select ok(not has_function_privilege('anon', 'public.complexes_to_geocode(integer)', 'execute'), 'anon 은 complexes_to_geocode 실행 불가');
select ok(has_function_privilege('service_role', 'public.upsert_kapt_list(text, jsonb)', 'execute'), 'service_role 은 upsert_kapt_list 실행 가능');
select ok(has_function_privilege('service_role', 'public.upsert_kapt_info(jsonb)', 'execute'), 'service_role 은 upsert_kapt_info 실행 가능');
select ok(has_function_privilege('service_role', 'public.match_complexes(boolean, integer)', 'execute'), 'service_role 은 match_complexes 실행 가능');
select ok((select 'enable_nestloop=off' = any(proconfig) from pg_proc where oid = 'public.match_complexes(boolean, integer)'::regprocedure),
  'match_complexes 는 중첩 루프를 끄고 실행(운영 timeout 원인 방지)');
select ok(has_function_privilege('service_role', 'public.complexes_to_geocode(integer)', 'execute'), 'service_role 은 complexes_to_geocode 실행 가능');
select ok(has_function_privilege('service_role', 'public.save_geocodes(jsonb)', 'execute'), 'service_role 은 save_geocodes 실행 가능');

-- ---------------------------------------------------------------------------
-- 이름 정규화
-- ---------------------------------------------------------------------------
select is(public.normalize_complex_name('경희궁자이2단지 아파트'), '경희궁자이2단지', '공백·"아파트" 삭제');
select is(public.normalize_complex_name('신당남산타운(분양)'), '신당남산타운분양', '괄호만 지우고 안 글자는 남김');
select is(public.normalize_complex_name('신당남산타운(분양)', true), '신당남산타운', 'p_drop_bracketed: 괄호 안 글자까지 삭제');
select is(public.normalize_complex_name('e편한세상·광교 SK'), 'e편한세상광교sk', '구두점 삭제, 소문자');
select is(public.normalize_complex_name('아파트'), null, '남는 글자가 없으면 null');
select is(public.strip_dong_prefix('논현동한화꿈에그린', '논현동'), '한화꿈에그린', '동 이름(논현동) 떼기');
select is(public.strip_dong_prefix('명륜아남1차', '명륜2가'), '아남1차', '동 이름 줄기(명륜) 떼기');
select is(public.strip_dong_prefix('대치', '대치동'), null, '다 떼고 남는 글자가 없으면 null');
select is(public.complex_name_variants('월계주공2단지', '월계동'), '{월계주공2,월계주공2단지,주공2,주공2단지}'::text[],
  '이름 변형: 동 이름 떼기 + 숫자 뒤 차/단지 삭제');
select ok(public.complex_name_variants('현대(6차)', '중계동') && public.complex_name_variants('중계현대6차', '중계동'),
  '"현대(6차)"와 "중계현대6차"는 같은 이름');

-- ---------------------------------------------------------------------------
-- K-apt 저장
-- ---------------------------------------------------------------------------
select is(
  public.upsert_kapt_list('11680', '[
    {"kapt_code":"K1","name":"은마","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K2A","name":"명륜아남1차아파트","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K2B","name":"주상복합아남아파트","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K3A","name":"가나","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K3B","name":"다라","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K4","name":"블록 아파트","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K5","name":"신당남산타운(분양)","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K6","name":"정릉","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K7","name":"다른동단지","umd_code":"10300","umd_name":"개포동"},
    {"kapt_code":"K8","name":"합친단지","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K11","name":"대치쌍용","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K12A","name":"대치주공1단지","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K12B","name":"대치주공2단지","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K13A","name":"래미안A","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K13B","name":"래미안a","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K14A","name":"대치현대","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"K14B","name":"현대","umd_code":"10600","umd_name":"대치동"},
    {"kapt_code":"","name":"코드없음"}
  ]'::jsonb),
  17, 'upsert_kapt_list: 코드 없는 행 제외 17건');

select is(public.upsert_kapt_list('11680', '[{"kapt_code":"K1","name":"은마아파트","umd_code":"10600","umd_name":"대치동"}]'::jsonb),
  1, '같은 코드는 갱신');
select is((select name from public.kapt_complexes where kapt_code = 'K1'), '은마아파트', '이름 갱신');
select is((select name_key from public.kapt_complexes where kapt_code = 'K1'), '은마', '이름이 바뀌면 트리거가 매칭 키도 다시 계산');

select is(
  public.upsert_kapt_info('[
    {"kapt_code":"K1","addr":"서울특별시 강남구 대치동 316 은마","road_addr":"서울특별시 강남구 삼성로 212","is_san":false,"bonbun":316,"bubun":0,
     "approved_on":"1979-08-30","households":4424,"buildings":28,"hallway_type":"복도식","parking_spaces":3021,"builder":"한보"},
    {"kapt_code":"K2A","is_san":false,"bonbun":1,"bubun":0,"households":436},
    {"kapt_code":"K2B","is_san":false,"bonbun":1,"bubun":0,"households":200},
    {"kapt_code":"K3A","is_san":false,"bonbun":2,"bubun":0},
    {"kapt_code":"K3B","is_san":false,"bonbun":2,"bubun":0},
    {"kapt_code":"K4","addr":"서울특별시 강남구 대치동 가-1블록 블록","is_san":null,"bonbun":null,"bubun":null,"households":900},
    {"kapt_code":"K5","is_san":false,"bonbun":5,"bubun":0,"households":3118},
    {"kapt_code":"K6","is_san":false,"bonbun":12,"bubun":0},
    {"kapt_code":"K7","is_san":false,"bonbun":7,"bubun":0},
    {"kapt_code":"K8","is_san":false,"bonbun":8,"bubun":0,"households":500},
    {"kapt_code":"K12A","is_san":false,"bonbun":556,"bubun":0},
    {"kapt_code":"K12B","is_san":false,"bonbun":556,"bubun":0},
    {"kapt_code":"없는코드","bonbun":1}
  ]'::jsonb),
  12, 'upsert_kapt_info: 목록에 있는 단지만 갱신');
select is((select count(info_synced_at)::int from public.kapt_complexes), 12, 'info_synced_at 기록(정보 안 받은 K11 제외)');

-- ---------------------------------------------------------------------------
-- 매칭
-- ---------------------------------------------------------------------------
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, umd_name, jibun, bonbun, bubun)
values
  ('T1',  '은마 (재건축)',      '11680', '10600', '대치동', '316',   316, 0),  -- 지번 후보 1개 → 이름 달라도 지번 매칭
  ('T2',  '주상복합아남',        '11680', '10600', '대치동', '1',     1,   0),  -- 지번 후보 2개 → 이름으로 고름
  ('T3',  '마바',               '11680', '10600', '대치동', '2',     2,   0),  -- 지번 후보 2개, 이름 안 맞음 → unmatched
  ('T4',  '블록',               '11680', '10600', '대치동', '가-',   0,   0),  -- 본번 0 → 이름 매칭
  ('T5',  '신당남산타운',        '11680', '10600', '대치동', '999',   999, 0),  -- 괄호 안 글자 제거 후 이름 매칭
  ('T6',  '정릉산',             '11680', '10600', '대치동', '산12',  12,  0),  -- 산 번지는 일반 번지와 다름 → unmatched
  ('T7',  '다른동단지',          '11680', '10600', '대치동', '77',    77,  0),  -- 같은 이름이 다른 동에만 → unmatched
  ('T8a', '합친단지',            '11680', '10600', '대치동', '8',     8,   0),  -- 두 단지가 K-apt 1개에 연결
  ('T8b', '합친단지(주상복합)',   '11680', '10600', '대치동', '8',     8,   0),
  ('T11', '쌍용',               '11680', '10600', '대치동', '11',    11,  0),  -- K-apt "대치쌍용" → 동 이름 떼고 이름 매칭
  ('T12', '주공2',              '11680', '10600', '대치동', '556',   556, 0),
  ('T13', '래미안A',            '11680', '10600', '대치동', '13',    13,  0),  -- 같은 동에 같은 이름 K-apt 2개 → 못 고름 → unmatched
  ('T14', '현대',               '11680', '10600', '대치동', '14',    14,  0);  -- 변형 겹침 2개(대치현대·현대) 중 정확히 같은 이름 1개 → 연결  -- 지번 후보 2개 중 이름 변형이 겹치는 "대치주공2단지"

select ok((select bool_and(name_key is not distinct from public.normalize_complex_name(name)
                    and name_variants = public.complex_name_variants(name, umd_name)) from public.complexes),
  '단지 추가 때 트리거가 name_key·name_variants 를 채움');

-- 한 번에 바꾸는 행 수를 나눈다(운영 statement timeout 대응, 2026-12-02)
select is((select (r ->> 'changed') || '/' || (r ->> 'more') from (select public.match_complexes(false, 4) as r) s), '4/true',
  'p_max_changes=4: 4행만 바꾸고 more=true');

select is(public.match_complexes(false) - 'changed' - 'more',
  '{"total": 13, "matched_jibun": 5, "matched_name": 4, "unmatched": 4, "pending": 0}'::jsonb,
  '나머지 매칭: 지번 5, 이름 4, 실패 4, pending 0');

select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T1'), 'K1/matched_jibun', '지번 후보 1개 → 지번 매칭');
select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T2'), 'K2B/matched_jibun', '지번 후보 여럿 → 이름 같은 후보');
select is((select match_status from public.complexes where apt_seq = 'T3'), 'unmatched', '지번 후보 여럿 + 이름 불일치 → unmatched');
select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T4'), 'K4/matched_name', '본번 0 → 이름 매칭');
select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T5'), 'K5/matched_name', '괄호 안 글자 제거 후 이름 매칭');
select is((select match_status from public.complexes where apt_seq = 'T6'), 'unmatched', '산 번지 ≠ 일반 번지');
select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T11'), 'K11/matched_name', '동 이름 뗀 이름 매칭(대치쌍용 = 쌍용)');
select is((select match_status from public.complexes where apt_seq = 'T13'), 'unmatched', '이름 단계 후보가 여럿(래미안A·래미안a)이면 unmatched');
select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T14'), 'K14B/matched_name', '변형 후보 여럿 중 정확히 같은 이름이 1개면 그 후보');
select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T12'), 'K12B/matched_jibun', '같은 지번 여러 후보 → 이름 변형으로 고름(주공2 = 대치주공2단지)');
select is((select match_status from public.complexes where apt_seq = 'T7'), 'unmatched', '다른 법정동 이름은 보지 않음');
select is((select count(*)::int from public.complexes where kapt_code = 'K8'), 2, 'K-apt 1개에 실거래 단지 2개 연결 가능');

select is(
  (select row(approved_on, households, buildings, hallway_type, parking_spaces, builder)::text
   from public.complexes where apt_seq = 'T1'),
  row(date '1979-08-30', 4424, 28::smallint, '복도식', 3021, '한보')::text,
  'K-apt 값 복사(사용승인일·세대수·동수·복도유형·주차·시공사)');
select ok((select kapt_synced_at is not null from public.complexes where apt_seq = 'T1'), 'kapt_synced_at 기록');
select is((select households from public.complexes where apt_seq = 'T3'), null, 'unmatched 는 K-apt 값 없음');

select is((public.match_complexes(true) ->> 'changed')::int, 0, '다시 돌려도 바뀌는 행 없음');
select is(public.match_complexes(false), '{"skipped": true}'::jsonb, 'pending 없으면 일일 호출은 건너뜀');

-- K-apt 값이 바뀌면(다음 달 동기화) 복사값도 바뀐다
select is(public.upsert_kapt_info('[{"kapt_code":"K1","addr":"서울특별시 강남구 대치동 316 은마","road_addr":"서울특별시 강남구 삼성로 212",
  "is_san":false,"bonbun":316,"bubun":0,"approved_on":"1979-08-30","households":4500,"buildings":28,"hallway_type":"복도식",
  "parking_spaces":3021,"builder":"한보"}]'::jsonb), 1, '다음 달 K-apt 갱신(세대수 변경)');
select is((public.match_complexes(true) ->> 'changed')::int, 1, 'K-apt 갱신 → 해당 단지만 갱신');
select is((select households from public.complexes where apt_seq = 'T1'), 4500, '세대수 갱신 반영');

-- 새 실거래 단지(pending)는 일일 호출로 매칭
insert into public.complexes (apt_seq, name, sigungu_code, umd_code, umd_name, jibun, bonbun, bubun)
values ('T9', '가나', '11680', '10600', '대치동', '2', 2, 0);
select is((public.match_complexes(false) ->> 'changed')::int, 1, '새 단지 1개만 갱신');
select is((select kapt_code || '/' || match_status from public.complexes where apt_seq = 'T9'), 'K3A/matched_jibun', '새 단지 매칭');

-- ---------------------------------------------------------------------------
-- 좌표
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.complexes_to_geocode(100)), 14, '좌표 없는 단지 전부 대상');
select is(
  (select row(g.sido_name, g.sigungu_name, g.umd_name, g.jibun, g.road_addr)::text from public.complexes_to_geocode(100) g
   join public.complexes c on c.id = g.id where c.apt_seq = 'T1'),
  row('서울특별시', '강남구', '대치동', '316', '서울특별시 강남구 삼성로 212')::text,
  '주소 후보: 실거래 지번 + K-apt 도로명');

select is(
  public.save_geocodes(jsonb_build_array(
    jsonb_build_object('id', (select id from public.complexes where apt_seq = 'T1'), 'lat', 37.4997, 'lng', 127.062),
    jsonb_build_object('id', (select id from public.complexes where apt_seq = 'T3')),
    jsonb_build_object('id', (select id from public.complexes where apt_seq = 'T4'), 'lat', 37.5))),
  2, 'save_geocodes: 위도만 있는 행은 무시');
select is((select row(lat, lng)::text from public.complexes where apt_seq = 'T1'), row(37.4997::float8, 127.062::float8)::text, '좌표 저장');
select is((select count(*)::int from public.complexes_to_geocode(100)), 12, '성공·실패한 단지는 대상에서 빠짐');

-- 실패 후 K-apt 정보가 새로 들어오면 다시 대상
update public.complexes set geocoded_at = now() - interval '1 day' where apt_seq = 'T4';
select is(public.save_geocodes(jsonb_build_array(jsonb_build_object('id', (select id from public.complexes where apt_seq = 'T4')))),
  1, '좌표 못 찾음 기록');
update public.complexes set geocoded_at = now() - interval '1 hour' where apt_seq = 'T4';
select is(public.upsert_kapt_info('[{"kapt_code":"K4","road_addr":"서울특별시 강남구 새주소 1"}]'::jsonb), 1, 'K-apt 주소 새로 들어옴');
select ok(exists (select 1 from public.complexes_to_geocode(100) g join public.complexes c on c.id = g.id where c.apt_seq = 'T4'),
  '실패 후 K-apt 주소가 새로 들어오면 다시 시도');

select * from finish();
rollback;

-- 평형 그룹 테스트 (BANB-143, QA docs/qa/tc-area-group-v1.md AG·AD·AV·AS). 실행: npm run db:test (로컬 Supabase)
-- 오늘 = 2026-12-01(원본 반기 = 28 이후, 6개월 창 = 2026-06-01 초과 ~ 2026-12-01). 금액 만원.
begin;
create extension if not exists pgtap with schema extensions;

select plan(61);

create function pg_temp.tr(p_apt text, p_area numeric, p_date text, p_price integer, p_cancel text default null)
returns jsonb language sql as $$
  select jsonb_build_object('apt_seq', p_apt, 'apt_name', p_apt, 'exclusive_area', p_area, 'contract_date', p_date,
    'price', p_price, 'floor', 5, 'is_direct', false, 'cancelled_on', p_cancel, 'dong', '101')
$$;
create procedure pg_temp.ingest(p_rows jsonb)
language plpgsql as $$ begin perform public.ingest_trades('11680', p_rows, date '2026-12-01'); end $$;
create function pg_temp.cx(p_apt text)
returns integer language sql as $$ select id from public.complexes where apt_seq = p_apt $$;
create function pg_temp.at(p_apt text, p_area numeric)
returns integer language sql as $$
  select a.id from public.area_types a join public.complexes c on c.id = a.complex_id
  where c.apt_seq = p_apt and a.exclusive_area = p_area
$$;
-- 단지의 그룹 구성: 그룹마다 전용 목록(전용 오름차순)
create function pg_temp.groups(p_apt text)
returns text language sql as $$
  select string_agg(s, ' | ' order by m)
  from (
    select g.exclusive_min as m,
           (select string_agg(a.exclusive_area::text, ',' order by a.exclusive_area)
            from public.area_types a where a.id = any(g.area_type_ids)) as s
    from public.area_groups g where g.complex_id = pg_temp.cx(p_apt)
  ) x
$$;
create function pg_temp.grp(p_apt text, p_area numeric)
returns public.area_groups language sql as $$
  select g.* from public.area_groups g where g.area_type_ids @> array[pg_temp.at(p_apt, p_area)]
$$;
create function pg_temp.slot(p_apt text, p_area numeric, p_half integer)
returns table (cnt integer, mx integer, mxd date, mn integer, med integer) language sql as $$
  select u.trade_count, u.max_price, u.max_date, u.min_price, u.median_price
  from public.area_groups g cross join lateral public.unpack_half_stats(g.stats) u
  where g.area_type_ids @> array[pg_temp.at(p_apt, p_area)] and u.half_no = p_half
$$;
-- 타입에 고정 반기(원본 없음) 요약을 붙인다(반기 < 28)
create procedure pg_temp.fixed(p_apt text, p_area numeric, p_half integer, p_cnt integer, p_mx integer, p_mxd date, p_mn integer, p_med integer)
language plpgsql as $$
begin
  insert into public.area_type_halves as x (area_type_id, stats)
  values (pg_temp.at(p_apt, p_area), public.pack_half_stats(p_half::smallint, p_cnt, p_mx, p_mxd, p_mn, p_med))
  on conflict (area_type_id) do update
    set stats = (select array_agg(e order by h, k) from (
          select u.half_no as h, p.k, p.e
          from public.unpack_half_stats(x.stats || excluded.stats) u
          cross join lateral unnest(public.pack_half_stats(u.half_no, u.trade_count, u.max_price, u.max_date, u.min_price, u.median_price))
            with ordinality as p (e, k)) s);
end $$;

-- ---------------------------------------------------------------------------
-- 권한
-- ---------------------------------------------------------------------------
select ok(has_table_privilege('anon', 'public.area_groups', 'select') and has_table_privilege('authenticated', 'public.area_groups', 'select'),
  '그룹 공개 읽기');
select ok(not has_table_privilege('anon', 'public.area_groups', 'insert')
          and not has_table_privilege('authenticated', 'public.area_groups', 'update')
          and not has_table_privilege('authenticated', 'public.area_groups', 'delete'), '그룹 쓰기 권한 없음');
select ok((select relrowsecurity from pg_class where oid = 'public.area_groups'::regclass), 'area_groups RLS 켜짐');
select ok(has_function_privilege('anon', 'public.area_group_half_series(integer, date)', 'execute'), '그룹 반기 조회는 anon 실행 가능');
select ok(not has_function_privilege('anon', 'public.refresh_area_groups(integer[], date)', 'execute')
          and not has_function_privilege('authenticated', 'public.refresh_area_group_rent(integer[], date)', 'execute')
          and not has_function_privilege('authenticated', 'public.rebuild_area_groups(integer, integer, date)', 'execute')
          and not has_function_privilege('authenticated', 'public.area_group_members(integer[])', 'execute'),
  '그룹 계산 함수는 anon·authenticated 실행 불가');
select ok(has_function_privilege('service_role', 'public.rebuild_area_groups(integer, integer, date)', 'execute'),
  'service_role 은 전체 다시 계산 실행 가능');

-- ---------------------------------------------------------------------------
-- 표본 적재 (일일 수집 경로 → refresh_area_type_summary → 그룹 자동 계산)
-- ---------------------------------------------------------------------------
call pg_temp.ingest(jsonb_build_array(
  -- gA 59.99(3건) · 60.00(2건)
  pg_temp.tr('GA', 59.99, '2026-03-19', 117000), pg_temp.tr('GA', 59.99, '2025-05-10', 110000), pg_temp.tr('GA', 59.99, '2024-05-10', 100000),
  pg_temp.tr('GA', 60.00, '2026-09-12', 140000), pg_temp.tr('GA', 60.00, '2025-10-17', 120000),
  -- gB 84.29 · 84.98 (각 3건)
  pg_temp.tr('GB', 84.29, '2026-01-10', 90000), pg_temp.tr('GB', 84.29, '2025-01-10', 88000), pg_temp.tr('GB', 84.29, '2024-01-10', 86000),
  pg_temp.tr('GB', 84.98, '2026-02-10', 91000), pg_temp.tr('GB', 84.98, '2025-02-10', 89000), pg_temp.tr('GB', 84.98, '2024-02-10', 87000),
  -- gC 84.10 · 84.90 · 85.05 · 85.20, gD 84.90 · 85.95
  pg_temp.tr('GC', 85.20, '2026-01-01', 1), pg_temp.tr('GC', 84.90, '2026-01-01', 1),
  pg_temp.tr('GC', 85.05, '2026-01-01', 1), pg_temp.tr('GC', 84.10, '2026-01-01', 1),
  pg_temp.tr('GD', 84.90, '2026-01-01', 1), pg_temp.tr('GD', 85.95, '2026-01-01', 1),
  -- gE 경계: 59.00·60.00(차이 1.00) / 59.01·60.00(차이 0.99)
  pg_temp.tr('GE1', 59.00, '2026-01-01', 1), pg_temp.tr('GE1', 60.00, '2026-01-01', 1),
  pg_temp.tr('GE2', 59.01, '2026-01-01', 1), pg_temp.tr('GE2', 60.00, '2026-01-01', 1),
  -- gV 값 계산: A 84.50 · B 84.60
  pg_temp.tr('GV', 84.50, '2026-07-10', 100000), pg_temp.tr('GV', 84.50, '2026-08-20', 120000), pg_temp.tr('GV', 84.50, '2026-09-12', 140000),
  pg_temp.tr('GV', 84.60, '2026-07-05', 110000), pg_temp.tr('GV', 84.60, '2026-10-01', 140000),
  -- gT 같은 날 두 타입: 높은 가격
  pg_temp.tr('GT', 59.50, '2026-09-12', 140000), pg_temp.tr('GT', 59.90, '2026-09-12', 138000),
  -- gX 대표 거래 수는 해제 제외: X 84.40 (1 유효 + 2 해제) · Y 84.70 (2 유효)
  pg_temp.tr('GX', 84.40, '2026-01-01', 1), pg_temp.tr('GX', 84.40, '2026-02-01', 2, '2026-03-01'), pg_temp.tr('GX', 84.40, '2026-03-01', 3, '2026-04-01'),
  pg_temp.tr('GX', 84.70, '2026-01-01', 1), pg_temp.tr('GX', 84.70, '2026-02-01', 2),
  -- gS 타입 1개
  pg_temp.tr('GS', 84.97, '2026-08-01', 90000), pg_temp.tr('GS', 84.97, '2026-05-01', 85000), pg_temp.tr('GS', 84.97, '2023-03-01', 70000)
));

-- ---------------------------------------------------------------------------
-- AG. 묶기 기준
-- ---------------------------------------------------------------------------
select is(pg_temp.groups('GA'), '59.99,60.00', 'AG-01 59.99·60.00 → 한 그룹');
select is(pg_temp.groups('GB'), '84.29,84.98', 'AG-02 84.29·84.98(차이 0.69) → 한 그룹');
select is(pg_temp.groups('GE2'), '59.01,60.00', 'AG-04 차이 0.99 → 한 그룹');
select is(pg_temp.groups('GE1'), '59.00 | 60.00', 'AG-05 차이 1.00 → 두 그룹(경계 포함)');
select is(pg_temp.groups('GC'), '84.10,84.90,85.05 | 85.20', 'AG-06·07 그룹 최소 84.10 기준(85.05 묶임, 85.20 새 그룹 — 연쇄 아님)');
select is(pg_temp.groups('GD'), '84.90 | 85.95', 'AG-08 84.90·85.95 → 두 그룹');
select is((select g.id from public.area_groups g where g.area_type_ids @> array[pg_temp.at('GC', 85.05)]), pg_temp.at('GC', 84.10),
  '그룹 id = 전용이 가장 작은 타입 id(입력 순서와 무관, AG-09)');
select is((select array_agg(area_type_id order by area_type_id) from public.area_group_members(array[pg_temp.cx('GC'), pg_temp.cx('GD')])
           where group_id = pg_temp.at('GD', 84.90)), array[pg_temp.at('GD', 84.90)],
  'AG-10 다른 단지의 같은 전용(84.90)은 묶이지 않음');
select is((select count(*)::int from public.area_groups where complex_id = pg_temp.cx('GS')), 1, '타입 1개 단지 = 그룹 1개');

-- AG-11 새 타입 수집: 60.50 → 같은 그룹, 그다음 59.40 → 최소가 59.40 이 되어 다시 묶임(60.50 은 1.10 차이로 새 그룹)
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('GA2', 59.99, '2026-01-01', 1), pg_temp.tr('GA2', 60.00, '2026-01-01', 1)));
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('GA2', 60.50, '2026-02-01', 1)));
select is(pg_temp.groups('GA2'), '59.99,60.00,60.50', 'AG-11 60.50 수집 → 같은 그룹(59.99 와 0.51)');
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('GA2', 59.40, '2026-03-01', 1)));
select is(pg_temp.groups('GA2'), '59.40,59.99,60.00 | 60.50', 'AG-11 59.40 수집 → 다시 계산(60.50 은 59.40 과 1.10 → 새 그룹)');
select is((select count(*)::int from public.area_groups where complex_id = pg_temp.cx('GA2')), 2, 'AG-11 옛 그룹 행이 남지 않음');

-- ---------------------------------------------------------------------------
-- AD. 대표 타입·표시 면적
-- ---------------------------------------------------------------------------
select is((pg_temp.grp('GA', 59.99)).rep_area_type_id, pg_temp.at('GA', 59.99), 'AD-05 대표 = 7년 유효 거래 최다(59.99 3건)');
select is((pg_temp.grp('GB', 84.29)).rep_area_type_id, pg_temp.at('GB', 84.29), 'AD-05 거래 수 같으면 전용 작은 쪽(84.29)');
select is((pg_temp.grp('GX', 84.40)).rep_area_type_id, pg_temp.at('GX', 84.70), 'AD-06 거래 수는 해제 제외(84.40 유효 1 < 84.70 유효 2)');
select is((pg_temp.grp('GA', 59.99)).trade_count_7y, 5, 'AV-11 7년 유효 거래 수 = 타입별 합(3 + 2)');
select is((pg_temp.grp('GX', 84.40)).trade_count_7y, 3, 'AV-11 해제 2건은 세지 않음');
select is((pg_temp.grp('GA', 60.00)).exclusive_min, 59.99::numeric(6,2), 'AD-01 표시 ㎡ 기준 = 그룹 최소 전용');
select is((pg_temp.grp('GA', 60.00)).exclusive_max, 60.00::numeric(6,2), '범위 표기용 최대 전용');

-- 공급면적: 대표(84.29)에 없고 84.98 에만 → 평 표시는 84.98 공급(AD-03), 범위는 있는 값만(AQ3)
update public.area_types set supply_area_source = 'not_found', supply_area_checked_at = now() where id = pg_temp.at('GB', 84.29);
do $$ begin perform public.save_supply_areas(pg_temp.cx('GB'), jsonb_build_array(jsonb_build_object('id', pg_temp.at('GB', 84.98), 'supply_cm2', 10724))); end $$;
select is((pg_temp.grp('GB', 84.29)).display_supply_area, 107.24::numeric(6,2), 'AD-03 대표에 공급 없음 → 공급 있는 타입(84.98) 값 — 공급 저장이 그룹을 갱신');
select is(array[(pg_temp.grp('GB', 84.29)).supply_min, (pg_temp.grp('GB', 84.29)).supply_max], array[107.24, 107.24]::numeric(6,2)[],
  'AD-09 공급 범위는 있는 값만(1개면 단일 값)');
-- gA: 대표 59.99 공급 81.30 / 60.00 공급 81.80
do $$ begin perform public.save_supply_areas(pg_temp.cx('GA'), jsonb_build_array(
  jsonb_build_object('id', pg_temp.at('GA', 59.99), 'supply_cm2', 8130), jsonb_build_object('id', pg_temp.at('GA', 60.00), 'supply_cm2', 8180))); end $$;
select is((pg_temp.grp('GA', 59.99)).display_supply_area, 81.30::numeric(6,2), 'AD-02 평 표시 = 대표 타입 공급(81.30)');
select is(array[(pg_temp.grp('GA', 59.99)).supply_min, (pg_temp.grp('GA', 59.99)).supply_max], array[81.30, 81.80]::numeric(6,2)[],
  'AD-07 공급 범위 81.30~81.80');

-- gN: 거래 0, 공급 없음 → 대표 = 전용 작은 쪽, 값 없음
insert into public.complexes (apt_seq, name, sigungu_code) values ('GN', 'GN', '11680');
insert into public.area_types (complex_id, exclusive_area) values (pg_temp.cx('GN'), 74.90), (pg_temp.cx('GN'), 74.50);
do $$ begin perform public.refresh_area_groups(array[pg_temp.cx('GN')], date '2026-12-01'); end $$;
select is((pg_temp.grp('GN', 74.90)).rep_area_type_id, pg_temp.at('GN', 74.50), 'AD-05 거래 0끼리도 같은 규칙(74.50)');
select ok((pg_temp.grp('GN', 74.90)).display_supply_area is null and (pg_temp.grp('GN', 74.90)).latest_price is null
          and (pg_temp.grp('GN', 74.90)).stats is null and (pg_temp.grp('GN', 74.90)).trade_count_7y = 0,
  'AD-04 공급·거래 모두 없음 → 표시 공급 null(화면 "전용 74㎡"), 값 null');

-- ---------------------------------------------------------------------------
-- AV. 그룹 값 (gV: A 84.50 · B 84.60)
-- ---------------------------------------------------------------------------
select is(array[(pg_temp.grp('GV', 84.50)).latest_price::text, (pg_temp.grp('GV', 84.50)).latest_date::text],
  array['140000', '2026-10-01'], 'AV-02 최근가 = 다른 타입(B)이 더 최근이면 B 값');
select is(array[(pg_temp.grp('GT', 59.50)).latest_price::text, (pg_temp.grp('GT', 59.50)).latest_date::text],
  array['140000', '2026-09-12'], 'AV-01 같은 날 두 타입 → 높은 가격');
select is(array[(pg_temp.grp('GA', 59.99)).latest_price::text, (pg_temp.grp('GA', 59.99)).latest_date::text],
  array['140000', '2026-09-12'], 'AR 표본형: 59.99 의 3월 11억 7,000 이 아니라 09-12 14억');
select is(array[(pg_temp.grp('GV', 84.50)).min_price_6m, (pg_temp.grp('GV', 84.50)).max_price_6m], array[100000, 140000],
  'AV-03 6개월 최저·최고 = 두 타입 합친 범위');
select is((select row(cnt, mx, mxd, mn, med)::text from pg_temp.slot('GV', 84.50, 41)), '(5,140000,2026-10-01,100000,120000)',
  'AV-05~07 원본 반기 2026H2: 건수 합 5, 최고 14억(두 타입 같은 값 → 늦은 날 10-01, AQ4), 최저 10억, 합친 원본 중앙값 12억');
select is((pg_temp.grp('GV', 84.50)).trade_count_7y, 5, 'AV-11 7년 거래 수 합');

-- 고정 반기(원본 없음): 타입별 요약을 가중 평균(근사)으로 합친다
call pg_temp.fixed('GV', 84.50, 20, 3, 60000, date '2016-03-01', 40000, 50000);
call pg_temp.fixed('GV', 84.60, 20, 1, 60000, date '2016-05-01', 52000, 52000);
call pg_temp.fixed('GV', 84.50, 21, 2, 51000, date '2016-08-01', 49000, 50001);
call pg_temp.fixed('GV', 84.50, 22, 2, 51000, date '2017-02-01', 49000, 50001);
call pg_temp.fixed('GV', 84.60, 22, 1, 50000, date '2017-03-01', 50000, 50000);
call pg_temp.fixed('GV', 84.50, 10, 1, 70000, date '2011-02-01', 70000, 70000);
do $$ begin perform public.refresh_area_groups(array[pg_temp.cx('GV')], date '2026-12-01'); end $$;
select is((select row(cnt, mx, mxd, mn, med)::text from pg_temp.slot('GV', 84.50, 20)), '(4,60000,2016-05-01,40000,50500)',
  'AV-08 고정 반기 중앙값 = (50,000×3 + 52,000×1) ÷ 4 = 50,500, 최고가 같으면 늦은 날(AQ4)');
select is((select med from pg_temp.slot('GV', 84.50, 22)), 50000, 'AV-08 150,002 ÷ 3 = 50,000.67 → 만원 내림 50,000');
select is((select row(cnt, med)::text from pg_temp.slot('GV', 84.50, 21)), '(2,50001)', 'AV-09 한 타입만 값 있는 고정 반기 → 그 값 그대로');
select is(array[(pg_temp.grp('GV', 84.50)).peak_price::text, (pg_temp.grp('GV', 84.50)).peak_date::text], array['140000', '2026-10-01'],
  'AV-04 전고점(2013~) = 그룹 반기 최고');
select is(array[(pg_temp.grp('GV', 84.50)).early_peak_price::text, (pg_temp.grp('GV', 84.50)).early_peak_date::text], array['70000', '2011-02-01'],
  'AV-04 전전고점(2006~2012) = 반기 요약만 있는 구간도 그룹 최고');

-- 장기 차트 조회: 대표가 아닌 타입 id 로도 그룹 시계열
select is((select trade_count from public.area_group_half_series(pg_temp.at('GV', 84.60), date '2026-12-01') where year = 2026 and half = 2), 5,
  '그룹 반기 조회: 대표 아닌 타입 id(84.60) → 그룹 값(건수 5)');
select is((select count(*)::int from public.area_group_half_series(pg_temp.at('GV', 84.60), date '2026-12-01')), 42,
  '그룹 반기 조회: 2006 상반기 ~ 현재 반기(42개)');
select is((select count(*)::int from public.area_group_half_series(-1, date '2026-12-01')), 0, '없는 id → 빈 결과');
select is((select count(*)::int from public.area_group_half_series(pg_temp.at('GN', 74.50), date '2026-12-01')), 0, '거래 없는 그룹 → 빈 결과');

-- AV-12 전월세: 매매는 두 타입, 전세는 B 에만 → 그룹 = 합친 매매 중위(5건 120,000) 기준
insert into public.rent_trades (area_type_id, contract_date, deposit, monthly_rent, contract_kind, trade_count)
values (pg_temp.at('GV', 84.60), date '2026-10-10', 70000, 0, 1, 1);
do $$ begin perform public.refresh_area_type_rent_stats(array[pg_temp.at('GV', 84.60)], date '2026-12-01'); end $$;
select is(array[(pg_temp.grp('GV', 84.50)).jeonse_price, (pg_temp.grp('GV', 84.50)).jeonse_ratio, (pg_temp.grp('GV', 84.50)).jeonse_gap],
  array[70000, 58, 50000], 'AV-12 그룹 전세가율 = 70,000 × 100 ÷ 120,000 → 58%, 갭 50,000(타입 B 만이면 56%)');
select is((select jeonse_ratio from public.area_types where id = pg_temp.at('GV', 84.60)), 56, '원본 타입 B 전세가율은 그대로(125,000 기준 56%)');

-- ---------------------------------------------------------------------------
-- AV-15 타입 1개 그룹: 값이 타입 값과 완전히 같음
-- ---------------------------------------------------------------------------
insert into public.rent_trades (area_type_id, contract_date, deposit, monthly_rent, contract_kind, trade_count)
values (pg_temp.at('GS', 84.97), date '2026-09-01', 60000, 0, 1, 1), (pg_temp.at('GS', 84.97), date '2026-09-02', 20000, 200, 1, 1);
do $$ begin perform public.refresh_area_type_rent_stats(array[pg_temp.at('GS', 84.97)], date '2026-12-01'); end $$;
call pg_temp.fixed('GS', 84.97, 12, 2, 60000, date '2012-02-01', 50000, 55000);
do $$ begin perform public.refresh_area_type_peaks(array[pg_temp.at('GS', 84.97)]); end $$;
do $$ begin perform public.refresh_area_groups(array[pg_temp.cx('GS')], date '2026-12-01'); end $$;
select is(
  (select row(g.latest_price, g.latest_date, g.min_price_6m, g.max_price_6m, g.peak_price, g.peak_date, g.early_peak_price, g.early_peak_date,
              g.jeonse_price, g.jeonse_count, g.jeonse_ratio, g.jeonse_gap, g.rent_yield_tenths, g.rent_count)::text
   from public.area_groups g where g.id = pg_temp.at('GS', 84.97)),
  (select row(a.latest_price, a.latest_date, a.min_price_6m, a.max_price_6m, a.peak_price, a.peak_date, a.early_peak_price, a.early_peak_date,
              a.jeonse_price, a.jeonse_count, a.jeonse_ratio, a.jeonse_gap, a.rent_yield_tenths, a.rent_count)::text
   from public.area_types a where a.id = pg_temp.at('GS', 84.97)),
  'AV-15 타입 1개: 최근가·6개월 범위·전고점·전전고점·전월세가 타입 값과 같음');
select ok((select g.stats from public.area_groups g where g.id = pg_temp.at('GS', 84.97))
          = (select x.stats from public.area_type_halves x where x.area_type_id = pg_temp.at('GS', 84.97)),
  'AV-15 타입 1개: 반기 요약 = 타입 요약 그대로');
select ok((pg_temp.grp('GS', 84.97)).early_peak_price = 60000 and (pg_temp.grp('GS', 84.97)).jeonse_price = 60000
          and (pg_temp.grp('GS', 84.97)).rent_yield_tenths is not null, 'AV-15 비교 값이 비어 있지 않음(전전고점·전세·월세)');

-- ---------------------------------------------------------------------------
-- 해제 반영(일일 수집 경로): gV B 의 10-01 거래가 해제되면 그룹 최근가가 바뀐다
-- ---------------------------------------------------------------------------
call pg_temp.ingest(jsonb_build_array(pg_temp.tr('GV', 84.60, '2026-10-01', 140000, '2026-11-01')));
select is(array[(pg_temp.grp('GV', 84.50)).latest_price::text, (pg_temp.grp('GV', 84.50)).latest_date::text],
  array['140000', '2026-09-12'], '해제되면 그룹 최근가 = 남은 거래 중 최근(A 09-12 14억)');
select is((pg_temp.grp('GV', 84.50)).trade_count_7y, 4, '해제 건은 그룹 거래 수에서 빠짐');
select is((select row(cnt, mx, mxd)::text from pg_temp.slot('GV', 84.50, 41)), '(4,140000,2026-09-12)', '해제 반영 반기 요약');

-- ---------------------------------------------------------------------------
-- AG-12 원본 보존: 전체 다시 계산 전후 원본 행·id 그대로 + 나눠서 실행
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000a001', 'ag1@test.local');
insert into public.user_complexes (user_id, area_type_id) values ('00000000-0000-0000-0000-00000000a001', pg_temp.at('GA', 60.00));
insert into public.user_area_notes (user_id, area_type_id, memo) values ('00000000-0000-0000-0000-00000000a001', pg_temp.at('GA', 60.00), 'm');
create temp table before_src on commit drop as
select 'area_types' as t, count(*) as n, sum(id::bigint) as s from public.area_types
union all select 'trades_recent', count(*), sum(price::bigint) from public.trades_recent
union all select 'area_type_halves', count(*), sum(area_type_id::bigint) from public.area_type_halves
union all select 'user_complexes', count(*), sum(area_type_id::bigint) from public.user_complexes
union all select 'user_area_notes', count(*), sum(area_type_id::bigint) from public.user_area_notes
union all select 'rent_trades', count(*), sum(area_type_id::bigint) from public.rent_trades;
delete from public.area_groups;
select is((public.rebuild_area_groups(0, 3, date '2026-12-01') ->> 'complexes')::int, 3, '전체 다시 계산: 단지 3개씩 나눠서');
do $$
declare v jsonb := public.rebuild_area_groups(0, 3, date '2026-12-01');
begin
  while v ->> 'next_after' is not null loop
    v := public.rebuild_area_groups((v ->> 'next_after')::int, 3, date '2026-12-01');
  end loop;
end $$;
select is((select count(*)::int from public.area_groups), (select count(distinct group_id)::int from public.area_group_members(array(select id from public.complexes))),
  '나눠서 끝까지 돌리면 모든 단지 그룹이 생김');
select is(pg_temp.groups('GC'), '84.10,84.90,85.05 | 85.20', '다시 계산해도 같은 구성');
select is((pg_temp.grp('GV', 84.50)).jeonse_ratio, 60,
  '전체 다시 계산이 그룹 전월세도 채움(해제 뒤 합친 매매 중위 115,000 → 60%)');
select results_eq(
  $$select 'area_types' as t, count(*) as n, sum(id::bigint) as s from public.area_types
    union all select 'trades_recent', count(*), sum(price::bigint) from public.trades_recent
    union all select 'area_type_halves', count(*), sum(area_type_id::bigint) from public.area_type_halves
    union all select 'user_complexes', count(*), sum(area_type_id::bigint) from public.user_complexes
    union all select 'user_area_notes', count(*), sum(area_type_id::bigint) from public.user_area_notes
    union all select 'rent_trades', count(*), sum(area_type_id::bigint) from public.rent_trades$$,
  $$select * from before_src$$,
  'AG-12 원본(area_types·trades·반기 요약·스크랩·메모·전월세) 행 수·id 그대로');
select is((select area_type_id from public.user_complexes where user_id = '00000000-0000-0000-0000-00000000a001'), pg_temp.at('GA', 60.00),
  'AS 저장된 대표 아닌 id(60.00) 스크랩은 그 id 그대로');
select ok((select area_type_ids @> array[pg_temp.at('GA', 60.00)] from public.area_groups where id = pg_temp.at('GA', 59.99)),
  'AS-01 대표 아닌 id 가 그룹 구성에 들어 있어 그룹으로 해석됨');

select * from finish();
rollback;

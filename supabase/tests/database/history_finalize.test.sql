-- 백필 반기 마감(pg_cron) 테스트 — BANB-71 2026-12-04 장애 대응. 실행: npm run db:test (로컬 Supabase, 빈 DB)
begin;
create extension if not exists pgtap with schema extensions;

select plan(14);

select ok(not has_function_privilege('anon', 'public.finalize_completed_history_halves(date, integer)', 'execute')
          and not has_function_privilege('authenticated', 'public.finalize_completed_history_halves(date, integer)', 'execute'),
  'anon·authenticated 는 마감 함수 실행 불가');
select ok(has_function_privilege('service_role', 'public.finalize_completed_history_halves(date, integer)', 'execute'),
  'service_role 실행 가능');

-- 평형 1개 + 임시 보관: 2019 하반기(27) 1건, 2019 상반기(26) 1건, 2018 하반기(25) 1건
insert into public.complexes (apt_seq, name, sigungu_code, build_year) values ('FZ-1', 'FZ-1', '11680', 2005);
insert into public.area_types (complex_id, exclusive_area) select id, 84 from public.complexes where apt_seq = 'FZ-1';
do $$ begin perform public.ingest_history_trades(jsonb_build_array(
  jsonb_build_object('apt_seq','FZ-1','exclusive_area',84,'contract_date','2019-08-01','price',100000,'floor',3,'dong','1','build_year',2005,'is_cancelled',false),
  jsonb_build_object('apt_seq','FZ-1','exclusive_area',84,'contract_date','2019-02-01','price',90000,'floor',3,'dong','1','build_year',2005,'is_cancelled',false),
  jsonb_build_object('apt_seq','FZ-1','exclusive_area',84,'contract_date','2018-08-01','price',80000,'floor',3,'dong','1','build_year',2005,'is_cancelled',false))); end $$;

-- 반기 목록 → done 키(수집 대상 시군구 전부 × 그 반기 6개월)
create function pg_temp.done_keys(p_halves integer[])
returns jsonb language sql as $$
  select jsonb_agg(c.code || ':' || to_char(public.half_start(h::smallint) + make_interval(months => i), 'YYYYMM'))
  from unnest(p_halves) h cross join generate_series(0, 5) i cross join public.sigungu_codes c
  where c.is_collected
$$;

select is(public.finalize_completed_history_halves(date '2026-12-04') - 'finalized',
  '{"complete_halves": 0, "all_done": false}'::jsonb, '다 받은 반기가 없으면 아무것도 마감하지 않음');
select is((select count(*)::int from public.trades_history_staging), 3, '임시 보관 그대로');

-- 반기 27 은 다 받음, 26 은 시군구 하나가 빠짐
insert into public.ops_metrics (job, detail)
values ('trades_history', jsonb_build_object('run', 'history', 'done', pg_temp.done_keys(array[27]))),
       ('trades_history', jsonb_build_object('run', 'history',
          'done', (select jsonb_agg(k) from jsonb_array_elements_text(pg_temp.done_keys(array[26])) k where k <> '11680:201901')));

select is((public.finalize_completed_history_halves(date '2026-12-04') -> 'finalized' -> 0 ->> 'half')::int, 27,
  '다 받은 반기 27 만 마감');
select is((select array_agg(contract_date order by contract_date) from public.trades_history_staging),
  array[date '2018-08-01', date '2019-02-01'], '반기 27 임시 보관만 지움, 덜 받은 26·안 받은 25 는 남음');
select is((select peak_price from public.area_types a join public.complexes c on c.id = a.complex_id where c.apt_seq = 'FZ-1'),
  100000, '마감한 반기로 전고점 계산');

-- 26 의 빠진 시군구·월을 마저 받음 + 25 도 다 받음 → 한 번에 1개씩(최근 반기부터)
insert into public.ops_metrics (job, detail)
values ('trades_history', jsonb_build_object('run', 'history', 'done', jsonb_build_array('11680:201901'))),
       ('trades_history', jsonb_build_object('run', 'history', 'done', pg_temp.done_keys(array[25])));
select is((public.finalize_completed_history_halves(date '2026-12-04') -> 'finalized' -> 0 ->> 'half')::int, 26,
  '최근 반기(26)부터 1개만 마감');
select is((select count(*)::int from public.trades_history_staging), 1, '25 는 다음 호출 몫');
select is(jsonb_array_length(public.finalize_completed_history_halves(date '2026-12-04', 5) -> 'finalized'), 1,
  'p_max_halves 를 늘려도 남은 행이 있는 반기만 마감(25)');
select is(jsonb_array_length(public.finalize_completed_history_halves(date '2026-12-04') -> 'finalized'), 0,
  '이미 마감한 반기(임시 보관 없음)는 다시 마감하지 않음');

-- 전 반기(0~27)를 다 받고 임시 보관이 비면 완료 기록 1회
select ok(not exists (select 1 from public.ops_metrics where job = 'trades_history' and detail ->> 'complete' = 'true'),
  '일부만 받았을 때는 완료 기록 없음');
insert into public.ops_metrics (job, detail)
values ('trades_history', jsonb_build_object('run', 'history', 'done', pg_temp.done_keys(array(select generate_series(0, 24)))));
select ok((public.finalize_completed_history_halves(date '2026-12-04') ->> 'all_done')::boolean,
  '28개 반기 모두 받고 임시 보관이 비면 all_done');
do $$ begin perform public.finalize_completed_history_halves(date '2026-12-04'); end $$;
select is((select count(*)::int from public.ops_metrics
           where job = 'trades_history' and detail ->> 'run' = 'history' and detail ->> 'complete' = 'true'), 1,
  '완료 기록(전월세 최초 적재 시작 조건)은 한 번만 남김');

select * from finish();
rollback;

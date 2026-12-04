-- 백필 반기 마감을 Edge Function 에서 pg_cron 으로 옮긴다 — BANB-71 운영 장애 대응 (2026-12-04)
--
-- 증상: 운영 백필(12-03 09:15~)에서 finalize_history_half RPC 가 매번 statement timeout(299건).
--   반기가 마감되지 않아 trades_history_staging 이 116만 행·109MB 까지 쌓였다(DB 258MB).
-- 원인: 반기 1개 마감에 운영에서 28~51초가 걸린다(평형 2.3만~3만 개 갱신 + 임시 보관 8만~17만 행 삭제).
--   Edge Function → PostgREST 경로는 authenticator 역할의 statement_timeout 8초를 받는다.
-- 수정: pg_cron(postgres 역할, 8초 제한 없음)이 15분마다 finalize_completed_history_halves() 를 불러
--   다 받은 반기를 1개씩 마감한다. Edge Function 은 받기만 한다.
--   모든 반기(0~27)를 다 받고 임시 보관이 비면 이 함수가 백필 완료 기록(job=trades_history, run=history, complete)을
--   한 번 남긴다. 전월세 최초 적재(BANB-98)는 이 기록을 보고 시작한다.

create or replace function public.finalize_completed_history_halves(
  p_today      date default current_date,
  p_max_halves integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_complete  smallint[];
  v_h         smallint;
  v_results   jsonb := '[]'::jsonb;
  v_n         integer := 0;
  v_all_done  boolean := false;
begin
  -- 다 받은 반기: 수집 대상 시군구 × 그 반기 6개월이 모두 trades_history 의 done 에 있다
  with d as (
    select distinct k
    from public.ops_metrics m
    cross join lateral jsonb_array_elements_text(coalesce(m.detail -> 'done', '[]'::jsonb)) as k
    where m.job = 'trades_history' and m.detail ->> 'run' = 'history'
  ),
  need as (
    select h::smallint as h,
           c.code || ':' || to_char(public.half_start(h::smallint) + make_interval(months => i), 'YYYYMM') as key
    from generate_series(0, 27) as h
    cross join generate_series(0, 5) as i
    cross join public.sigungu_codes c
    where c.is_collected
  )
  select array_agg(h order by h desc) into v_complete
  from (
    select need.h
    from need
    left join d on d.k = need.key
    group by need.h
    having count(d.k) = count(*)
  ) s;

  -- 다 받았고 임시 보관 행이 남은 반기를 최근 반기부터 p_max_halves 개 마감
  foreach v_h in array coalesce(v_complete, '{}'::smallint[]) loop
    exit when v_n >= p_max_halves;
    if exists (
      select 1 from public.trades_history_staging s
      where s.contract_date >= public.half_start(v_h)
        and s.contract_date < public.half_start((v_h + 1)::smallint)
    ) then
      v_results := v_results || jsonb_build_array(public.finalize_history_half(v_h, p_today));
      v_n := v_n + 1;
    end if;
  end loop;

  -- 모두 끝났으면 완료 기록을 한 번 남긴다
  if coalesce(cardinality(v_complete), 0) = 28
     and not exists (select 1 from public.trades_history_staging)
  then
    v_all_done := true;
    if not exists (
      select 1 from public.ops_metrics
      where job = 'trades_history' and detail ->> 'run' = 'history' and detail ->> 'complete' = 'true'
    ) then
      perform public.log_ops_metric('trades_history', 0, 0, 0,
        jsonb_build_object('run', 'history', 'complete', true, 'done', '[]'::jsonb, 'calls', 0));
    end if;
  end if;

  return jsonb_build_object(
    'finalized', v_results,
    'complete_halves', coalesce(cardinality(v_complete), 0),
    'all_done', v_all_done
  );
end;
$$;
comment on function public.finalize_completed_history_halves is
  '다 받은 백필 반기를 최근 것부터 p_max_halves 개 마감. 전부 끝나면 trades_history 완료 기록. pg_cron 15분마다(postgres 역할).';

revoke all on function public.finalize_completed_history_halves(date, integer) from public, anon, authenticated;
grant execute on function public.finalize_completed_history_halves(date, integer) to service_role;

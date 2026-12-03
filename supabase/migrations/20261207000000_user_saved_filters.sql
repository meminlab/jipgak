-- 저장한 지도 필터(BANB-84 S2, BANB-89). 계정 저장이라 폰·PC에서 같은 목록을 본다.
-- 이름: 앞뒤 공백 없이 1~20자(char_length = 코드 포인트), 사용자별 유니크. 사용자당 20개(트리거, 동시 저장도 잠금으로 막음).
-- RLS: 본인 행만 select/insert/update/delete, anon 권한 없음. service_role 읽기 함수는 두지 않는다(S5).

create table public.user_saved_filters (
  id          bigint generated always as identity primary key,
  user_id     uuid  not null default auth.uid() references auth.users (id) on delete cascade,
  name        text  not null
              constraint user_saved_filters_name_check
              check (char_length(name) between 1 and 20 and name = btrim(name) and name ~ '\S'),
  filter      jsonb not null
              constraint user_saved_filters_filter_check check (jsonb_typeof(filter) = 'object'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint user_saved_filters_user_name_key unique (user_id, name)
);
comment on table public.user_saved_filters is
  '저장한 지도 필터(이름 + 필터 jsonb). "내 예산까지"는 금액이 아니라 ''budget''으로 저장해 불러올 때 다시 판정. 본인만.';

create trigger user_saved_filters_set_updated_at
  before update on public.user_saved_filters
  for each row execute function public.set_updated_at();

-- 사용자당 20개 상한. 같은 사용자의 동시 insert 는 트랜잭션 잠금으로 줄 세워 20개를 넘지 않게 한다(QA S-11).
create function public.user_saved_filters_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('user_saved_filters:' || new.user_id::text, 0));
  if (select count(*) from public.user_saved_filters where user_id = new.user_id) >= 20 then
    raise exception 'user_saved_filters_limit: 저장한 조건은 20개까지예요'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger user_saved_filters_limit
  before insert or update of user_id on public.user_saved_filters
  for each row execute function public.user_saved_filters_limit();

alter table public.user_saved_filters enable row level security;
revoke all on public.user_saved_filters from anon, authenticated;
grant select, insert, update, delete on public.user_saved_filters to authenticated;
create policy "own rows select" on public.user_saved_filters for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own rows insert" on public.user_saved_filters for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "own rows update" on public.user_saved_filters for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own rows delete" on public.user_saved_filters for delete to authenticated
  using (user_id = (select auth.uid()));

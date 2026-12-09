## 용적률·건폐율·세대수·주차 수집 운영 (BANB-107, BANB-123)

명세 BANB-92 F7의 용적률·건폐율을 어떻게 받고 고르는지 정리한다. BANB-123부터 같은 응답으로 세대수·총주차대수도 저장한다(아래 "세대수·주차"). 값(키·비밀)은 이 문서·커밋·댓글에 쓰지 않는다.

### 구성
| 무엇 | 어디 | 하는 일 |
|---|---|---|
| `collect-ratios` Edge Function | `supabase/functions/collect-ratios` | cron 이 부른다(`x-cron-secret`, verify_jwt = false). 조회 전 단지를 id 순으로 받아 대장을 부르고 저장 |
| 값 고르기(순수 함수) | `supabase/functions/_shared/ratio.ts` | 규칙 1~4, 조회 순서, 하루 남은 호출 수. 단위 테스트 `ratio.test.ts`(QA V1~V14) |
| 세대수·주차 고르기(순수 함수) | `supabase/functions/_shared/counts.ts` | 같은 응답에서 세대수·주차(BANB-123). 단위 테스트 `counts.test.ts` |
| 응답 해석 | `supabase/functions/_shared/ledger.ts` | 공급면적과 같은 XML 해석·오류 분류·주소 키(`ledgerTarget`) |
| DB | `supabase/migrations/20261214000000_building_ratios.sql`, `20261215000000_ledger_counts.sql` | 컬럼 + `ratio_targets` / `save_ratios` / `record_ratio_errors`(service_role 전용). 세대수 칸과 함수 수정은 두 번째 파일 |
| cron | `supabase/scripts/schedule_ratios.sql` | 전체 1회 수집(5분마다, 끝나면 해제) + 새 단지(매일 09:00·09:30 KST) |
| 화면 | `src/lib/ratio.ts`, `src/lib/counts.ts`, `src/screens/detail/InfoCard.tsx` | 정수 % 내림(지도 필터 BANB-108도 같은 함수), 단지 정보 한 줄. 세대수·주차는 K-apt 우선·없으면 대장으로 합침(`repo.ts`가 조회 직후) |

### 컬럼 (`complexes`)
- `floor_area_ratio`·`building_coverage_ratio`: 원값 numeric(반올림 없음). 범위 밖 값은 DB 제약으로도 막는다(용적률 1~1,500, 건폐율 1~100).
- `floor_area_ratio_source`·`building_coverage_ratio_source`: 값을 쓴 곳 또는 미확인 사유. 두 값은 따로 판정한다.

| 값 | 뜻 |
|---|---|
| `recap` / `title` | 총괄표제부 / 표제부 주건축물 1동에서 씀 |
| `no_address` / `block_jibun` | 주소 연결 실패(법정동·지번 없음 / 블록 지번). 호출하지 않음 |
| `not_registered` | 총괄표제부·표제부 모두 0건 |
| `no_value` | 값이 0·빈 값 |
| `out_of_range` | 값은 있으나 범위 밖 |
| `conflict` | 총괄표제부가 여러 개이고 값이 다름(표제부로 넘어가지 않음) |
| `multi_main` | 총괄에서 못 구했고 주건축물이 2동 이상 |
| `error` | 서로 다른 날 3번 연속 호출 오류 |

- `ratio_checked_at`: null 이면 조회 전(수집 대상, 상세에서 줄 숨김). 값이 있으면 확인함(미확인 포함) → 다시 부르지 않는다.
- `ratio_error_count`·`ratio_error_on`: 호출 오류(HTTP 오류·빈 본문·시간 초과·API 오류 코드, 재시도 3번 뒤)는 확인함으로 기록하지 않는다. 그날은 다시 부르지 않고, 다음 날 다시 부른다. 서로 다른 날 3번째면 `error`로 확인함.
- 특정 사유만 다시 부르기(예: 주소 연결을 고친 뒤):
```sql
update complexes set floor_area_ratio = null, building_coverage_ratio = null,
  floor_area_ratio_source = null, building_coverage_ratio_source = null, ratio_checked_at = null, ratio_error_count = 0, ratio_error_on = null
where floor_area_ratio_source in ('no_address', 'block_jibun');
-- daily cron 이 하루 약 50단지씩 이어 부른다. 수가 많으면 mode=daily 로 10분마다 부르는 임시 cron 을 걸고 끝나면 해제한다
-- (backfill cron 은 complete 기록이 있으면 첫 실행에 스스로 해제되므로 다시 쓰지 않는다).
```

### 세대수·주차 (BANB-123)
같은 총괄표제부·표제부 응답에서 고른다. 이 값 때문에 호출을 늘리지 않는다.
- 세대수 `hhldCnt`, 주차 = `indrAutoUtcnt`+`indrMechUtcnt`+`oudrAutoUtcnt`+`oudrMechUtcnt`(총괄 `totPkngCnt`는 쓰지 않음 — 표본에서 8/53행이 네 값 합과 달랐고 K-apt 일치율이 나아지지 않음).
- 규칙(세대수·주차 따로): 같은 지번을 2개 이상 단지가 쓰면 미확인 → 총괄표제부 0을 뺀 값이 모두 같으면 씀(다르면 미확인) → 없으면 표제부 합(세대수는 주건축물만, 주차는 전체 행) → 표제부를 안 불렀거나 끝 쪽까지 못 받았거나 합이 0이면 미확인. `hoCnt`로 대신하지 않는다.
- 세대수 표제부 합: 0세대 주건축물은 주용도(`mainPurpsCdNm`, 표본 표제부 130행 모두 있음)가 비주거면 빼고, 주거 용도(`RESIDENTIAL_PURPOSES` = 단독주택·공동주택·아파트·연립주택·다세대주택·다가구주택·다중주택·공관·기숙사) 또는 빈 값이면 미확인(`residential_zero`).
- K-apt 칸(`households`·`parking_spaces`)과 분리해 `ledger_households`·`ledger_parking_spaces`에 둔다. K-apt 동기화는 이 칸을 건드리지 않는다. 화면·필터는 K-apt가 있으면 K-apt, 없으면 대장(항목마다 따로).

| `ledger_*_source` 값 | 뜻 |
|---|---|
| `recap` / `title` | 총괄표제부 / 표제부 합에서 씀 |
| `no_address` / `block_jibun` | 주소 연결 실패(호출 안 함) |
| `shared_lot` | 같은 지번(법정동·본번·부번·산)을 2개 이상 단지가 씀 |
| `not_registered` | 총괄표제부·표제부 모두 0건 |
| `no_value` | 값이 0·빈 값(표제부까지 봄) |
| `conflict` | 총괄표제부가 여러 개이고 값이 다름 |
| `title_skipped` | 총괄에 값이 없는데 용적률이 총괄에서 정해져 표제부를 부르지 않음(호출 안 늘림) |
| `incomplete` | 표제부를 끝 쪽까지 못 받음(주건축물 2동이 보여 멈췄거나 3쪽 넘음) |
| `residential_zero` | 세대수만: 표제부 주거 용도(또는 용도 빈 값) 주건축물에 0세대 동이 있음 |
| `error` | 서로 다른 날 3번 연속 호출 오류 |

- 수집 대상 = `ledger_counts_checked_at is null`(용적률 조회 전 단지 + 용적률은 확인했지만 세대수는 아직인 단지). 용적률을 이미 확인한 단지는 같은 순서로 다시 부르되 용적률은 덮어쓰지 않는다(`ratio_done`). 그 단지가 같은 지번 공유면 부르지 않고 `shared_lot`.
- 오류 칸(`ratio_error_count`·`ratio_error_on`)은 같은 호출이라 함께 쓴다. 3번째 오류면 용적률(조회 전일 때만)과 세대수·주차를 `error`로 확인함.
- 표본(2026-12-04, 100단지·230호출): K-apt 세대수 없는 70곳 중 세대수 62곳(89%)·주차 47곳(67%) 채움, K-apt 있는 30곳의 대장 값 일치율 세대수 ±5% 24/26(92%)·주차 ±10% 19/22(86%), 단지당 2.3호출, `hhldCnt` 0·`hoCnt` 있음 0건.
- 특정 사유만 다시 부르기(예: 규칙을 바꾼 뒤): `update complexes set ledger_households = null, ledger_parking_spaces = null, ledger_households_source = null, ledger_parking_source = null, ledger_counts_checked_at = null where ledger_households_source = 'title_skipped';` — 용적률은 그대로 두고 세대수만 다시 부른다.

### 조회 순서와 호출 수
1. 총괄표제부(`getBrRecapTitleInfo`) 1쪽.
2. 두 값 중 하나라도 규칙 1에서 못 구했으면(0·빈 값·범위 밖·0건) 표제부(`getBrTitleInfo`) 1쪽. 표제부가 100동을 넘고 주건축물이 아직 2동 미만이면 최대 3쪽까지.
   3쪽(300동)까지 받고도 끝까지 못 받았으면 주건축물 수를 다 세지 못한 것이라 `multi_main`(미확인)으로 둔다.
- 호출 간격 0.7초, 실패하면 1·2·4초 뒤 다시(공급면적과 같음). 다시 보낸 호출도 센다.
- 5단지가 잇달아 오류면 그 실행을 멈춘다(장애 때 한도를 덜 쓰게, `stopped = error_streak`).
- 한도 초과(22·429)·인증 오류면 그날 멈춘다. 공급면적 지연 수집(`supply_area`)과 같은 키라 서로의 멈춤도 본다.

### 하루 상한
- 이 수집 6,000건, 공급면적 지연 수집과 합쳐 8,000건(실패·재시도 포함). 공급면적 함수도 두 기록을 합쳐 8,000건을 넘지 않는다.
- 닿으면 API 를 부르지 않고 `deferred`로 끝나고, 다음 날(서울) 이어서 한다.

### 기록 (`ops_metrics`, job = `ratio_collect`)
호출이나 저장이 있었던 실행마다 1행. `detail = { mode, calls, complexes, saved, far: {출처별 수}, bcr: {출처별 수}, oor_recap, oor_title, title_calls_complexes, hh: {출처별 수}, pk: {출처별 수}, hh_filled, pk_filled, recheck, errors, error_final, remaining_before, pending, stopped?, error? }`. far·bcr 는 이번에 용적률을 확인한 단지만, hh·pk 는 세대수를 확인한 모든 단지(recheck = 그중 용적률은 이미 확인한 단지). 전체 1회 수집(세대수까지)이 끝나면 `{ complete: true }` 1행. 로컬 표본 호출은 `mode = sample` 행으로 같은 날 호출 수에 넣는다.
```sql
-- 날짜별 호출 수(두 수집 구분, QA E7-07)
select (recorded_at at time zone 'Asia/Seoul')::date as day, job, sum((detail->>'calls')::int) as calls
from ops_metrics where job in ('ratio_collect', 'supply_area') group by 1, 2 order by 1, 2;

-- 채움률(전체·1990 이전)과 출처별 건수
select count(*) filter (where ratio_checked_at is not null) as checked,
       count(*) filter (where floor_area_ratio is not null or building_coverage_ratio is not null) as filled_any,
       count(*) filter (where floor_area_ratio is not null and building_coverage_ratio is not null) as filled_both,
       count(*) filter (where coalesce(extract(year from approved_on)::int, build_year) < 1990 and ratio_checked_at is not null) as old_checked,
       count(*) filter (where coalesce(extract(year from approved_on)::int, build_year) < 1990 and floor_area_ratio is not null) as old_far
from complexes;
select floor_area_ratio_source, count(*) from complexes group by 1 order by 2 desc;

-- 세대수·주차 채움(대장만 / K-apt와 합친 값)과 사유별 건수 (BANB-123)
select count(*) filter (where ledger_counts_checked_at is not null) as counts_checked,
       count(ledger_households) as ledger_hh, count(ledger_parking_spaces) as ledger_pk,
       count(coalesce(households, ledger_households)) as merged_hh, count(coalesce(parking_spaces, ledger_parking_spaces)) as merged_pk,
       count(*) as total
from complexes;
select ledger_households_source, count(*) from complexes group by 1 order by 2 desc;

-- 범위 밖 건수(총괄/표제부)
select sum((detail->>'oor_recap')::int) as oor_recap, sum((detail->>'oor_title')::int) as oor_title from ops_metrics where job = 'ratio_collect';
```

### 처음 배포 (QA 통과 후, 머지 직전)
1. 마이그레이션 적용: `supabase db push` (운영 DB, `20261214000000_building_ratios`)
2. 함수 배포: `supabase functions deploy collect-ratios` 와 `supabase functions deploy supply-area`(합산 상한). `DATA_GO_KR_KEY`·`CRON_SECRET`은 이미 등록돼 있음.
3. Vault 비밀 `collect_ratios_url` 추가 후 `supabase/scripts/schedule_ratios.sql` 실행.
4. 다음 날 같은 시각쯤 확인: `net._http_response` 상태 코드·본문, `ops_metrics` 날짜별 호출 수(≤ 6,000), 확인한 단지 수가 늘었는지.

### 세대수·주차 배포 (BANB-123, QA 통과 후 머지 직전)
0. (착수 때 함) `collect-ratios-backfill` cron 일시 정지: `select cron.alter_job((select jobid from cron.job where jobname = 'collect-ratios-backfill'), active := false);`
1. 마이그레이션 적용: `supabase db push`(`20261215000000_ledger_counts`). 이미 용적률을 확인한 단지는 세대수만 다시 대상이 된다.
2. 함수 배포: `supabase functions deploy collect-ratios`.
3. backfill cron 다시 켜기: `select cron.alter_job((select jobid from cron.job where jobname = 'collect-ratios-backfill'), active := true);`
4. 다음 날 같은 시각쯤 확인: `net._http_response` 상태·본문, `ops_metrics` 의 `hh_filled`·`pk_filled`·`recheck`, 위 채움 쿼리.

### 운영 기록
- 2026-12-04 10:38 KST 마이그레이션 적용, 함수 배포, cron 등록. 첫 2회 실측은 호출 1건 약 3.3초, 한 번에 약 9단지, 단지당 약 3.4호출(빈 본문 재시도 포함)이었다. 로컬 표본(2초, 2.1호출)보다 느려 backfill 을 10분 → 5분마다로 바꿨다. 하루 상한 6,000건 기준 전체 약 11일 [추정].
- 2026-12-04 11:11 KST BANB-123 착수: backfill cron 일시 정지(그때까지 확인 92곳). 로컬 표본 238호출(필드 확인 2 + 표본 230 + 로컬 함수 확인 6)은 `ops_metrics` `mode = sample` 2행으로 기록.
- 2026-12-09 01:57 KST 전체 1회 수집 완료(`complete` 기록). 다음 실행에서 backfill cron 이 스스로 해제됐고, daily cron(새 단지)만 남았다. 오류로 `error` 처리된 단지 0곳.
  - 호출(건축HUB 건축물대장, `ratio_collect`, 실패·재시도·표본 포함): 12-04 6,000 · 12-05 6,000 · 12-06 6,000 · 12-07 6,000 · 12-08 6,000 · 12-09 3,047(09:00 daily 포함), 합계 33,047. 공급면적(`supply_area`)은 하루 0~11건이라 합산 8,000 아래.
  - 하루 확인 단지: 3,824 · 4,479 · 3,432 · 2,988 · 2,635 · 1,541. 뒤쪽(id 큰 단지)일수록 표제부까지 부르는 단지가 많아 단지당 호출이 1.3 → 2.3으로 늘었다.
  - 채움률(용적률 기준): 전체 85.3%(16,051 / 18,807), 1990 이전(사용승인일, 없으면 준공연도) 21.1%(361 / 1,707). 건폐율 16,040곳, 둘 다 16,005곳.
  - 출처별 단지 수(용적률): 표제부 8,495 · 총괄표제부 7,556 · 주건축물 2동 이상 1,877 · 값 없음 471 · 대장 0건 340 · 블록 지번 45 · 총괄 값 다름 22 · 범위 밖 1. 범위 밖 값은 총괄 41건, 표제부 7건 나왔다(총괄 범위 밖은 표제부로 넘어가 대부분 채워짐).
  - 세대수·주차(BANB-123): K-apt 빈 단지 중 대장으로 채움 세대수 9,316 / 9,789(95.2%), 주차 8,213 / 10,097(81.3%). 합친 값이 있는 단지 세대수 18,334(97.5%), 주차 16,923(90.0%).

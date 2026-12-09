## 실거래 수집 운영 (BANB-66)

명세 3·4·6·7절의 실거래 수집을 어떻게 돌리는지 정리한다. 값(키·비밀)은 이 문서·커밋·댓글에 쓰지 않는다.

### 구성
| 무엇 | 어디 | 하는 일 |
|---|---|---|
| `collect-trades` Edge Function | `supabase/functions/collect-trades` | 공공데이터 API 호출 → `ingest_trades()` 적재 → `ops_metrics` 기록 |
| 응답 해석(순수 함수) | `supabase/functions/_shared/rtms.ts` | XML 파싱, `dealAmount` 쉼표 제거, 해제(`cdealType=O`)·등기일 변환, 작업 목록 계산. 단위 테스트 있음 |
| DB 함수 | `supabase/migrations/20261201000000_trades_collect.sql` | `ingest_trades` / `refresh_area_type_summary` / `archive_trades` / `log_ops_metric` (service_role 전용) + 수도권 시군구 시드 |
| cron | `supabase/scripts/schedule_collect.sql` | 일일 갱신·최초 적재·6개월 창 재계산(매일 06:00)·월 이관 스케줄 (운영 DB 에 1회 실행) |

### 모드
- `daily`: 이번 달 포함 최근 3개월을 다시 받는다. 신규 거래는 추가되고 해제는 같은 키로 덮어써 `cancelled_on`이 채워진다.
- `backfill`: 84개월(7년)을 최근 달부터 받는다. 호출마다 끝난 `시군구:월`을 `ops_metrics.detail.done`에 남기고, 다음 호출은 남은 것부터 받는다. 호출이 끝날 때마다 `archive_trades()`로 24개월 지난 달을 배열로 압축한다.
- 특정 시군구·월만: `{"mode":"backfill","codes":["11680"],"months":["202610"]}` (run = `manual:날짜`)
- 한도 초과·인증 오류면 그 호출은 즉시 멈추고 기록한다. 다음 cron 호출이 이어서 시도한다(명세 6절).
- 평형 요약: 새 거래가 들어오면 `ingest_trades`가 그 평형을 다시 계산한다. 새 거래가 없어도 날짜가 바뀌면 6개월 창이 밀리므로 `refresh_6m_window()`가 매일 06:00에 6개월 값이 있는 평형 전체를 다시 계산한다(평형 3만 개·거래 50만 건 기준 0.12초). 7년 삭제로 최근 거래가 사라진 평형은 `archive_trades()`가 최근가를 다시 계산한다.

### 처음 배포 (QA 통과 후, 머지 직전)
1. 마이그레이션 적용: `supabase db push` (운영 DB)
2. 함수 비밀: `supabase secrets set CRON_SECRET=<임의 긴 값>` (`DATA_GO_KR_KEY`는 이미 등록됨)
3. 함수 배포: `supabase functions deploy collect-trades` (config.toml 의 `verify_jwt = false` 반영)
4. Vault 비밀 2개 등록 후 `supabase/scripts/schedule_collect.sql` 실행
5. 확인: `select job, recorded_at, error_count, detail->>'stopped', detail->>'remaining' from ops_metrics order by id desc limit 10;`
6. 최초 적재가 끝나면(`trades_backfill` 에 `complete: true`) `select cron.unschedule('collect-trades-backfill');`

### 운영 반영 기록 (2026-12-01)
- 마이그레이션 `20261201000000_trades_collect`, `20261201000001_service_role_reads` 적용. `CRON_SECRET` 등록, `collect-trades` 배포(verify_jwt=false), Vault 2개 + cron 4개 등록.
- 클라우드 프로젝트는 새 테이블을 service_role 에도 자동 GRANT 하지 않는다. 함수가 직접 읽는 `sigungu_codes`·`ops_metrics`만 별도 마이그레이션으로 열었다. 로컬도 `auto_expose_new_tables = false`로 맞춰 같은 누락을 테스트에서 잡는다.
- 운영에서 1개월(83개 시군구, 약 2만 건)을 호출 1번에 처리해 CPU 한도 오류 없음을 확인했다. cron → pg_net → 함수 경로도 200 응답을 확인했다.

### 디스크 I/O 경고 대응 (2026-12-02)
- 무료 플랜 디스크 I/O 예산 경고가 왔다. DB 읽기는 거의 메모리(shared buffers)에서 끝나므로(`blks_read` 누적 1,714) 예산을 쓰는 것은 **쓰기**(임시 파일·WAL)다.
- 원인 1순위: `ingest_trades`가 매번 부르던 요약 갱신이 `trades_7y` 전체를 해시 조인하며 임시 파일로 넘쳤다(누적 임시 쓰기 약 7.3GB, 호출당 약 1.1MB). 핫픽스 #10(평형별 인덱스 조회) 뒤 11분 측정에서 임시 쓰기 1.2MB로 사실상 사라졌다.
- 남은 쓰기는 최초 적재 자체(적재 + 24개월 지난 달 배열 이관)다. WAL 약 290MB/시간(5분·25,000건 기준).
- 조치: 최초 적재 cron 을 15분·15,000건으로 줄였고, 끝나면 스스로 해제한다. 2006~2019 백필(BANB-71)도 15분 주기로 바꿨고, 7년 적재가 끝난 뒤에만 돈다(함수 조건).
- BANB-71 백필 등록 시점: 7년 적재 완료 기록(`ops_metrics` job=`trades_backfill`, run=`init`, complete) 뒤 **12시간이 지나야** `schedule_history.sql`을 실행한다. 이 조건은 cron 이 아니라 BANB-71 확인 wakeup(매일 09:00 KST)이 지킨다.
- 확인 방법: `extensions.pg_stat_statements`의 `temp_blks_written`·`wal_bytes`, `pg_stat_wal.wal_bytes`를 일정 시간 간격으로 두 번 재서 차이를 본다.

### 실데이터로 확인한 것 (2026-12-01, 로컬 전체 적재)
- **시군구 개편:** 과거 달도 신설 코드(화성 41591~41597, 부천 41192~41196, 인천 28125·28155·28275·28290)로만 조회되고, 구 코드(41590·41190·28110·28140·28260)는 0건이다. 구 코드는 수집하지 않는다. `aptSeq` 앞자리는 구 코드가 남아 있을 수 있다(예: `41590-…`).
- **같은 키 중복:** 같은 응답에 해제 건과 유효 건이 같은 키(평형·계약일·가격·층·동)로 함께 오는 경우가 있다(정정 재신고로 보임). 유효 건을 남긴다. 완전히 같은 행 2건(같은 층 다른 호로 보임)은 1건으로 합쳐진다. 강남구 1개월 169건 중 1건이었다. 가격 요약에는 영향이 없다.
- **초당 요청 제한(23):** 빈 달처럼 응답이 빠르면 걸린다. 호출 간격을 60ms 이상 두고, 걸리면 1·2·4·8초 뒤 같은 페이지를 다시 시도한다.
- **CPU:** 응답 1,000건 파싱에 약 13ms가 든다(로컬 실측). 무료 플랜 CPU 2초를 넘지 않도록 호출 1번에 25,000건까지만 처리하고(`maxItems`), 남은 것은 다음 cron 호출이 받는다.

### 용량 (2026-12-01 로컬 실측)
| 항목 | 값 |
|---|---|
| 1개월(2026-10) | 20,150건, `trades_recent` 1.77MB (1건 약 88B, 인덱스 포함) |
| 7년(2020-01~2026-11) | 1,569,641건 = 최근 24개월 500,642건 + 아카이브 1,068,999건(163,475행) |
| 테이블 | `trades_recent` 45MB / `trades_archive` 21MB / `area_types` 7.6MB(60,874) / `complexes` 3.8MB(18,795) |
| DB 전체 | 압축 후 94MB, 적재 직후 135MB(이관 과정에서 생긴 빈 공간. autovacuum 이 재사용) |
- 300MB 기준 안이라 명세 4절의 줄이는 방법은 적용하지 않는다. 보관 기간이 7년으로 고정이라 이후에도 비슷하게 유지될 것으로 본다.
- `ops_metrics.db_size_bytes`에 호출마다 DB 용량이 남는다. 내 조건 화면 맨 아래에 최신값을 "N MB / 500MB"로 보여 주고, 350MB(70%)를 넘으면 주황 경고, 450MB(90%)를 넘으면 빨강으로 바뀐다. MB = 1,000,000바이트, 경계는 초과 기준(BANB-64 Q17)(BANB-71).
- 로그 보존(BANB-153): `prune-ops-logs-daily` cron(매일 02:15 KST, `supabase/scripts/schedule_log_retention.sql`)이 `prune_ops_logs()`를 부른다.
  - `cron.job_run_details`: 14일 보존.
  - `ops_metrics`: 90일 보존. 90일 지난 행은 하루 1행(그날 `db_size_bytes` 최대)과 진행 상태 행만 남긴다. 진행 상태 행은 날짜가 아닌 run(`init`·`history`·`heating-backfill`)의 모든 행과 run 없는 완료 표시(`ratio_collect` complete)다. `ops_metrics`는 Edge Function 이 이어받기·완료 판정에 읽으므로 **손으로 지우지 않는다**(지우면 끝난 백필이 처음부터 다시 돈다).
  - `net._http_response`: pg_net 이 6시간 지나면 스스로 지운다(`pg_net.ttl`).
  - 결과: `select recorded_at, db_size_bytes, detail from ops_metrics where job = 'log_prune' order by id desc limit 5;`

## 반기 요약·전고점·전전고점 (BANB-71)

명세 v0.4 4·5·7절. 마이그레이션 `20261203000000_area_type_halves.sql`.

### 구성
| 무엇 | 하는 일 |
|---|---|
| `area_type_halves` | 평형 1행. `stats int[]`에 거래가 있는 반기만 반기마다 int 4개 `[meta, 최고가, 최저가, 중앙값]`. meta = 건수·최고가 계약일·반기 번호. 공개 읽기 |
| `area_types.peak_*` / `early_peak_*` | 전고점(2013~) / 전전고점(2006~2012). 반기 요약에서 계산, 해제 제외, 같은 가격이면 먼저 도달한 날짜 |
| `refresh_area_type_summary()` | (교체) 기존 요약 + 원본 반기 재계산 + 고점. `ingest_trades`가 바뀐 평형마다 부르므로 일일 수집·해제가 자동 반영된다 |
| `rebuild_area_type_halves()` | 전체 평형의 원본 반기·고점 재계산. 배포 직후 1회 |
| `archive_trades()` | (교체) 7년 넘은 원본은 그 반기 요약이 있을 때만 지운다. 없으면 남기고 `kept_without_summary`로 보고 |
| `area_type_half_series(평형 id)` | 장기 차트 조회(공개). 2006 상반기~현재 반기, 거래 없는 반기는 건수 0·가격 null, 진행 중 반기 표시 |
| `collect-trades` `{"mode":"history"}` | 2006-01~2019-12 백필. 받아서 임시 보관(`trades_history_staging`)에 넣기만 한다 |
| `finalize_completed_history_halves()` (pg_cron `finalize-history-halves`, 15분마다 7분 늦게) | 83개 시군구 × 6개월을 다 받은 반기를 최근 것부터 1개씩 `finalize_history_half()`로 마감(요약만 남기고 임시 보관분 삭제). 전 반기가 끝나고 임시 보관이 비면 완료 기록(`trades_history` run=`history` `complete`)을 한 번 남긴다 — 전월세 최초 적재(BANB-98)의 시작 조건 |

- **원본 반기와 고정 반기:** 7년 보관 시작일(이번 달 1일 − 83개월)부터 6개월이 다 남은 첫 반기(`raw_half_from`, 2026-12 기준 2020 상반기)부터는 원본에서 다시 계산한다. 그 앞 반기는 저장된 값을 그대로 쓴다(백필 값, 또는 원본이 지워지기 전 마지막 계산값). 두 차트 값 맞춤 대상은 원본 반기다(Q22).
- **일일 갱신 범위:** 바뀐 평형의 원본 반기 14개 안팎을 다시 계산한다. 거래가 바뀌지 않은 반기는 값이 그대로 나온다. 1개월치 평형 11,647개를 한 번에 갱신하는 데 1.6초가 걸렸다(로컬, 운영 데이터 사본).

### 백필 실행 조건 (함수가 스스로 확인)
1. 7년 적재 완료(`trades_backfill` run=init `complete`). 기존 평형에만 매칭하므로 평형이 다 만들어진 뒤에 돈다.
2. 오늘(서울) 일일 수집 완료. 일일 수집 호출을 먼저 확보한다.
3. 오늘 RTMS 호출 합계(일일·7년 적재·백필, 실패 포함) < 8,000. 한도에 닿으면 그 호출에서 멈추고 다음 날 이어 받는다.
4. 백필 누적 호출 < 14,000(83 × 168 = 13,944 + 여유 56). 운영은 `pageSize` 5000으로 돌려 한 달이 한 번에 온다(노원 2006-03 1,123건 확인). 그래서 호출 수 = 작업 수다.
5. 1회 처리량 `maxItems` 15,000(BANB-66 디스크 I/O 대응과 같은 값). 하루 약 3,600개 작업 → 전체 약 4일.

- 매칭: `apt_seq` + 전용면적(0.01㎡)이 기존 평형과 같아야 한다. 안 맞으면 버리고 `unmatched`로 센다(새 단지·평형을 만들지 않음).
- 재건축 전 건물 제외: 적재 함수(`ingest_history_trades`)는 거래 `buildYear` ≠ `complexes.build_year`이면 뺀다(`rebuild_excluded`). 이번 백필에서는 0건이었다(API가 옛 거래에도 현재 건물 연도를 넣음). 확정 규칙(명세 5절, 2026-12-06)은 "계약일이 단지 건축연도 − 1년(1월 1일)보다 앞선 백필 거래 제외"이고, 백필이 끝난 뒤 반기 요약에서 한 번 정정했다(아래). 백필을 다시 돌릴 일이 생기면 적재 함수도 이 규칙으로 바꿔야 한다.
- 같은 달을 다시 받아도 임시 보관 유니크 키(평형·계약일·가격·층·동)로 두 번 세지 않는다.
- 호출마다 `ops_metrics`(job = `trades_history`)에 `done`(끝난 시군구:월), `calls`, `counts`(rows / out_of_range / unmatched / rebuild_excluded / build_year_unknown / cancelled / staged)를 남긴다. 반기를 마감하면 job = `history_finalize`로 결과(반기, 평형 수, 삭제한 임시 보관 행 수)를 남긴다.
- **반기 마감을 Edge Function 에서 하지 않는 이유 (2026-12-04 장애):** 반기 1개 마감에 운영에서 28~51초가 걸린다. Edge Function → PostgREST 경로는 `authenticator`의 statement_timeout 8초를 받아 매번 실패했고, 그사이 임시 보관이 116만 행·109MB까지 쌓였다. pg_cron 은 postgres 역할이라 이 제한이 없다.

### 배포 (QA 통과 후, 머지 직전)
1. `supabase db push` (마이그레이션 적용)
2. `supabase functions deploy collect-trades`
3. `select public.rebuild_area_type_halves((now() at time zone 'Asia/Seoul')::date);` — 원본 반기·고점 첫 계산(7년 적재가 아직 진행 중이어도 된다. 이후 적재분은 `ingest_trades`가 갱신한다)
4. 7년 적재 완료 기록에서 12시간이 지난 뒤(BANB-66 I/O 대응) `supabase/scripts/schedule_history.sql` 실행 — cron `collect-trades-history`(15분마다)·`finalize-history-halves`(15분마다, 7분 늦게)
5. 진행 확인:
   ```sql
   select recorded_at, detail->>'stopped' stopped, detail->>'remaining' remaining, (detail->>'calls')::int calls,
          detail->'counts' counts
   from ops_metrics where job = 'trades_history' order by id desc limit 10;
   select recorded_at, detail from ops_metrics where job = 'history_finalize' order by id desc limit 5;
   select count(*) from trades_history_staging;  -- 반기 1~2개 분량(수만~수십만 행)을 넘어 계속 늘면 마감이 막힌 것
   ```
6. 끝나면(`complete: true`) `select cron.unschedule('collect-trades-history'); select cron.unschedule('finalize-history-halves');` 그다음 `vacuum full public.trades_history_staging, public.area_type_halves;`로 쌓였던 빈 공간을 돌려준다

### 용량 실측 (2026-12-01, 로컬, API 호출 0)
운영 데이터 사본(평형 47,553개, 원본 2024-07~2026-11)으로 쟀다. 로컬에 있던 7년 원본은 지워진 상태였고, 운영 7년 적재는 진행 중이다(2024-07까지).
2006년~(반기 42개) 크기는 평형마다 건축연도부터 2026 하반기까지 반기 수 × 실제 채움률(2025 상반기~2026 상반기에 거래가 있던 반기 비율 0.63)로 반기 수를 잡고, 그 길이의 배열을 만들어 쟀다.

| 저장 방식 | 평형 47,553개 | 평형 60,874개 환산(7년 적재 완료 기준) |
|---|---|---|
| **채택: 평형 1행, int[] 1개, 거래 있는 반기만(반기당 16B)** | **19MB** | **약 24MB** |
| 평형 1행, int[] 1개, 빈 반기도 채움 | 28MB | 약 36MB |
| 평형 1행, 항목별 배열 5개(최고·최고일·최저·중앙·건수) | 36MB | 약 46MB |
| 반기마다 1행 | 79MB | 약 100MB |
| (참고) 현재 원본 반기만 실제 적재 | 6.1MB (141,915 반기) | |

- 50MB 이하라 반기 단위로 간다(연 단위로 바꾸지 않음). 채움률은 지금 평형(최근 거래가 있는 평형)으로 잰 값이라, 거래가 뜸한 평형이 더해지는 7년 적재 뒤에는 더 낮아져 크기가 줄어드는 쪽이다 [추정].
### 백필 결과 (2026-12-03 09:15 ~ 12-06 09:31 KST, 운영)
| 항목 | 값 |
|---|---|
| RTMS 호출(백필) | 13,944건 = 83개 시군구 × 168개월(작업 수와 같음, 상한 14,000 안). 날짜별 12-03 3,277 / 12-04 3,872 / 12-05 5,922 / 12-06 873. 시험 호출 5건(12-03) 별도. API 실패 0 |
| 받은 거래 | 3,579,293건 → 임시 보관 3,448,442건(같은 키 중복 45,168건 합침) |
| 매칭 안 돼 버린 거래 | 85,683건(2.4%). 재건축으로 `aptSeq`가 바뀐 옛 단지 거래가 대부분 [추정] |
| 재건축 규칙(`buildYear` ≠ 단지 건축연도)으로 뺀 거래 | 0건. API 가 옛 거래에도 지금 건물의 건축연도를 넣는 것으로 보인다 [추정]. 건축연도 없음 0건, 해제 표시 0건(해제 신고는 2021년부터) |
| 반기 마감 | 28개 반기 모두. 반기당 운영 28~95초(2006 하반기 21만 행이 최대) |
| 고점 | 평형 60,914개 중 전고점 60,850개, 전전고점 37,347개. 전고점이 백필 구간(2013~2019)에서 나온 평형 2,145개 |
| `area_type_halves` | 60,855행, 반기 988,355개, **20MB**(`vacuum full` 뒤) |
| DB 전체 | 백필 직후 265MB → `vacuum full`(임시 보관·반기 요약) 뒤 **184MB**(300MB 목표 안) |

- 재건축 확인: 래미안대치팰리스(2015)·아크로리버파크(2016)·신반포자이(2018)·헬리오시티(2018)는 요약이 준공 연도부터 시작하고 전전고점이 없다. 재건축 전 거래가 섞이지 않았다.
- 예외 정정(2026-12-06, 기획 결정 A): 단지 건축연도 − 1년(1월 1일)보다 앞선 백필 반기(0~27)를 지우고 고점을 다시 계산했다. 평형 16개에서 반기 73개를 지웠다. 전전고점이 사라진 평형은 8개(광명해모로이연 4, 현대(6차) 3, 리베하임 1)이고, 전고점이 바뀐 평형은 없다. 준공 1년 안의 거래(예: 東분당파크뷰 2012-12, 건축연도 2013)는 규칙대로 남겼다. 정정 뒤 위반 0건.

## 전월세 (BANB-98)

BANB-92 F6. 마이그레이션 `20261211000000_rent_trades.sql`, 함수는 같은 `collect-trades`(모드 `rent_backfill`·`rent_daily`), cron 은 `supabase/scripts/schedule_rent.sql`.

### 구성
| 무엇 | 하는 일 |
|---|---|
| `_shared/rent.ts` | 전월세 응답 → 적재 행(보증금·월세 쉼표 제거, 계약구분 코드, 보증금·월세 모두 0 인 행 버림). XML 파싱·오류 분류는 매매와 같은 함수. 단위 테스트 있음 |
| `rent_trades` | 원본 최근 7개월. (평형, 계약일, 보증금, 월세, 계약구분) 1행 + `trade_count`. 공개 읽기 |
| `ingest_rent_trades(시군구, 'YYYYMM', 행, 오늘)` | 매매와 같은 매칭(aptSeq → 단지, 전용 0.01㎡ → 평형). 단지·평형을 새로 만들지 않음. 같은 키 건수 덮어쓰기, 응답에 나온 단지의 그 달 행 중 응답에 없는 행 삭제, 바뀐 평형 요약 재계산. 매칭률·계약구분 분포를 돌려준다 |
| `refresh_area_type_rent_stats(평형[], 오늘)` | 평형 요약 재계산(`calc_rent_stats`). 값이 바뀐 평형만 쓴다 |
| `refresh_area_type_summary()` | (교체) 매매 요약 끝에 위 함수를 부른다 → 매매만 새로 들어와도 전세가율·갭·월세수익률이 바뀐다 |
| `refresh_rent_window(오늘)` | 매일: `rent_keep_from`(이번 달 1일 − 6개월) 전 원본 삭제 + 원본·요약이 있는 평형 재계산(창 밀림) |

### 실행 조건 (함수가 스스로 확인, 안 되면 API 를 부르지 않고 `skipped`로 끝나며 `ops_metrics`에 남기지 않음)
- `rent_backfill`(run=`init`): BANB-71 백필 완료(`trades_history` run=`history` complete) → 오늘 매매 일일 수집 완료 → 오늘 전월세 호출 < 8,000.
- `rent_daily`(run=서울 날짜): 전월세 최초 적재 완료(`rents_backfill` run=`init` complete) → 오늘 매매 일일 수집 완료 → 호출 < 8,000.
- 수동(`"months": ["202610"]`, run=`manual:날짜`)도 같은 조건을 지킨다. `"force": true`일 때만 앞의 두 조건을 건너뛴다(하루 상한은 그대로). 로컬 실측용.
- 호출 수는 매매(`RTMS_JOBS`)와 따로 센다(`rents_backfill`·`rents_daily`의 `detail.calls`, 실패·재시도 포함).
- 호출마다 `ops_metrics`(job = `rents_backfill`|`rents_daily`)에 `done`·`calls`·`counts`(rows / matched / unmatched_complex / unmatched_area / before_keep / jeonse / wolse / kind_blank / kind_new / kind_renewal / kind_other / upserted / deleted / stats_changed / invalid)·`kind_other_values`(계약구분 원문 변형과 건수)를 남긴다.

### 배포 (QA 통과 후, 머지 직전)
1. `supabase db push` (마이그레이션 적용. 다른 마이그레이션 이슈와 동시에 하지 않음)
2. `supabase functions deploy collect-trades`
3. BANB-71 백필 완료를 확인한 뒤 `supabase/scripts/schedule_rent.sql` 실행(cron 3개: `collect-rents-backfill` 15분, `collect-rents-daily` 06:00~07:50 KST 10분, `refresh-rent-window-daily` 08:30 KST)
4. 첫 1개월(가장 최근 완결 달)이 다 들어오면 용량을 잰다: `select pg_total_relation_size('rent_trades')`. 7배가 70MB 를 넘으면 cron 을 멈추고(`select cron.unschedule('collect-rents-backfill')`) 기획에 보고한다.
5. 진행 확인:
   ```sql
   select recorded_at, job, detail->>'stopped' stopped, detail->>'remaining' remaining, (detail->>'calls')::int calls, detail->'counts' counts
   from ops_metrics where job in ('rents_backfill', 'rents_daily', 'rent_window') order by id desc limit 10;
   ```
6. 다음 날 같은 시각쯤 확인: cron 기록만 보지 않고 `net._http_response`의 상태 코드·본문, `rent_trades` 행 수·`area_types` 값 있는 평형 수가 늘었는지 본다.

### 실측 (2026-12-03, 로컬, 운영 단지·평형·매매 사본 + 실제 API)
운영 `complexes`(18,796)·`area_types`(60,883)·`trades_recent`(2026-05~)를 로컬에 복사하고 2026-10 한 달을 `force`로 받았다.

| 항목 | 값 |
|---|---|
| 호출 | 99건(83개 시군구, 시군구당 약 1.2쪽) + 응답 확인 표본 1건 |
| 받은 거래 | 50,473건(전세 24,858 / 월세 25,615) |
| 평형까지 연결 | 40,183건 **79.6%** (단지 없음 7,446건 14.8% / 평형 없음 2,844건 5.6%) |
| 계약구분 | 신규 29,007 (57.5%) / 갱신 20,762 (41.1%) / 빈 값 704 (1.4%) / 그 밖 0 |
| 원본 | 38,155행(같은 값 합침), `rent_trades` **4.53MB**(표 2.0MB + 인덱스 2.5MB) → 7개월 약 **32MB** |
| 시간 | 25,000건 처리 호출 1번 약 13초. `refresh_rent_window` 평형 16,923개 6.3초 |
- 단지 없음은 7년간 매매가 없는 임대 전용 단지(행복주택·공공임대·신축 임대 등)가 대부분이다(마포 표본 127건 중 리마크빌마포 77·가좌행복주택 12 등). 평형 없음은 매매에 없는 면적이거나 면적이 정수(`59`)로 와서 0.01㎡ 단위로 안 맞는 경우다.
- 갱신이 41%라 "갱신 제외" 규칙의 효과가 크다(빈 값이 대부분이면 다시 보기로 한 조건에 해당하지 않음).

## 평형 그룹 (BANB-143)

같은 단지에서 그룹 최소 전용과 1㎡ 미만 차이인 타입을 한 평형으로 묶은 계산값(`area_groups`, `supabase/migrations/20261222000000_area_groups.sql`). 원본(`area_types`·`trades_*`·`area_type_halves`·`user_*`)은 지우거나 옮기지 않는다.

### 갱신 경로

| 경로 | 그룹에서 다시 계산하는 것 |
|---|---|
| `refresh_area_type_summary` 끝(일일 수집·해제 반영·월 이관) | `refresh_area_groups(그 단지들)`: 구성·대표·표시 면적·최근가·6개월 범위·반기 요약·고점·7년 거래 수 |
| `refresh_area_type_rent_stats` 끝(전월세 적재·매일 `refresh_rent_window`·위 매매 갱신) | `refresh_area_group_rent(그 단지들)`: 전세가·전세가율·갭·월세수익률 |
| `save_supply_areas`(공급면적 지연 수집) | 그 단지 `refresh_area_groups`(평 표시·공급 범위) |

- 백필 반기 마감(`finalize_history_half`)은 연결하지 않았다(백필 완료, 12-06). 다시 돌리면 끝에 `rebuild_area_groups`를 한 번 돌린다.
- 운영 실측(12-09, 읽기 전용): 타입 60,931 → 그룹 46,165(합쳐지는 그룹 10,166, 단지 7,271). ㎡ 표시(최소 전용 버림)가 겹치는 그룹 0. 85㎡ 경계(최소 ≤ 85 < 최대)를 걸치는 그룹 2개 — 필요 자금 계산 면적은 그룹 최소 전용이다.
- 시간(운영 실측 12-09): 전체 다시 계산 1,000단지당 1~12초(총 약 2분). 최근 3일 거래 단지 109곳 갱신 0.4초(캐시 찬 상태, 첫 호출 5.1초).
- `20261222000001_area_groups_perf.sql`: 처음 버전은 고점·반기 최고가 날짜를 그룹마다 전체 집합에서 다시 찾아 1,000단지에 115초가 걸렸다(세 번째 배치 5분 초과). distinct on + 조인으로 바꿔 같은 결과로 11.5초(같은 배치를 다시 돌려 바뀐 행 0 확인).

### 배포 (QA 통과 후, 머지 직전. BANB-123 마이그레이션 적용 뒤, 수집 cron 시간 피해서)

1. `supabase db push`(이 마이그레이션). 적용 직후 `area_groups`는 비어 있다 — 새 화면은 3번이 끝난 뒤 배포(머지)한다. 옛 화면은 `area_types`만 읽어 영향 없음.
2. 원본 보존 확인용 숫자를 적어 둔다: `select count(*), sum(id::bigint) from area_types;` · `user_complexes`·`user_area_notes` 행 수.
3. 전체 그룹 계산을 나눠서(1회 1,000단지, 다음 `p_after` = 결과의 `next_after`, null 이면 끝):
   ```sql
   set statement_timeout = '5min';
   select public.rebuild_area_groups(0, 1000);          -- → {"next_after": 1234, "ms": …}
   select public.rebuild_area_groups(1234, 1000);       -- next_after 가 null 이 될 때까지
   ```
4. 확인: `select count(*), count(*) filter (where type_count > 1) from area_groups;`(≈ 46,165 / 10,166) · 2번 숫자 그대로 · `select * from area_groups where complex_id = 4147;`(3행, 59㎡ 최근가 2026-09-12 140000, 84㎡ 2026-10-07 153000).

### 운영 적용 기록

| 일시(KST) | 내용 |
|---|---|
| 2026-12-09 10:00 | `20261222000000_area_groups.sql` 적용(`supabase db push`). rebuild 배치 1·2(1,000단지씩) 115초·100초, 배치 3 은 5분 초과로 롤백 |
| 2026-12-09 10:06 | `20261222000001_area_groups_perf.sql` 적용. 배치 1 다시 실행 11.5초·바뀐 행 0(결과 같음) → 단지 2,027~ 끝까지 17배치 88초 |
| 2026-12-09 10:10 | 확인: 그룹 46,165(여러 타입 10,166), 단지 18,807/18,807, 그룹에 안 든 타입 0. 원본 그대로(`area_types` 60,931·`area_type_halves` 60,874·`trades_recent` 506,280·`user_complexes` 5 — 행 수·id 합 적용 전과 같음). 4147: 59㎡ 114630 대표·2026-09-12 14억 / 84㎡ 59587 대표·2026-10-07 15억 3,000 / 105㎡ |

## 평형 그룹 — 내 단지·비교·추천 (BANB-144)

`supabase/migrations/20261223000000_area_group_market.sql`. 테이블 구조·원본은 그대로, 함수 2개만 바꾼다.

- `refresh_area_market_metrics`: 평형 그룹 1개당 1행. `area_market_metrics.area_type_id` = **그룹 id**(`area_groups.id`). 그룹 안 모든 타입 거래를 합쳐 현재가·전고점·방어율·12개월 유효 거래·회전율(유효 거래·이상치 규칙 그대로). 그룹 id 가 아닌 행은 갱신 끝에서 지운다.
- `recommend_complexes`: 후보 = 그룹 1개당 1개(구간·예산 면적 = 그룹 최소 전용, 예산 가격 = 그룹 최근가). 결과 `id` = 대표 타입 id, `typeIds`·`exclusiveMax` 추가.
- 내 단지·비교는 앱(읽을 때 그룹으로 해석)만 바뀐다. `user_complexes`·`user_area_notes`·기기 비교함 저장 id 는 옮기거나 지우지 않는다.

### 배포 (QA 통과 후, 머지 직전. 08:00 시장 지표 cron·04~08시 수집 시간 피해서)

1. `supabase db push`(이 마이그레이션).
2. 바로 시장 지표 재계산 1회(그 전까지는 그룹 id 와 같은 타입의 옛 타입 지표가 쓰인다):
   ```sql
   set statement_timeout = '10min';
   select public.log_ops_metric('market_metrics', null, (r ->> 'rows_written')::integer, 0, r)
   from (select public.refresh_area_market_metrics((now() at time zone 'Asia/Seoul')::date) as r) x;
   ```
3. 확인: `select count(*) from area_market_metrics;` = `select count(*) from area_groups;`(≈ 46,165) · 그룹 id 아닌 행 0 · 4147 `area_type_id in (114630, 6603, 86996)` 3행(59㎡ 현재가 137,500 = 직거래 6억 5,000 빠짐).
4. 머지(새 화면). 옛 화면은 결과 `id`·값이 그룹 기준이어도 그대로 그려진다(타입 1개 그룹은 같은 값).

- 운영 사전 실행(12-09 10:24 KST, 임시 함수 + 트랜잭션 ROLLBACK, 운영 데이터 변경 없음): 재계산 110초(기존 약 142초), 46,165행 쓰기·14,766행 지움. 후보 수(조건 없음) 60,931 → 46,165, 시장 점수 있는 후보 40,105 → 29,524.

### 운영 적용 기록 (BANB-144)

| 일시(KST) | 내용 |
|---|---|
| 2026-12-09 10:44 | `20261223000000_area_group_market.sql` 적용(`supabase db push`), QA 통과 후 머지 직전 |
| 2026-12-09 10:44 | 시장 지표 재계산 1회 85.7초(쓰기 46,165·지움 14,766, `ops_metrics` market_metrics 기록). 확인: 지표 행 46,165 = 그룹 수, 그룹 id 아닌 행 0. 4147 59㎡(114630) 현재가 137,500·12개월 유효 4 / 84㎡(6603) 152,500·8 / 105㎡(86996) 전고점 174,800 |

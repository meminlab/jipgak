# 추천 운영 (BANB-128 R1)

명세: BANB-109 "A2. 추천 — 확정 명세 v4"(출퇴근 시간 모드 제외). 화면은 내 단지 탭 `스크랩 | 추천`.

## 구성

| 구분 | 위치 | 내용 |
|---|---|---|
| DB | `supabase/migrations/20261217000000_recommend.sql` | `policy_rules` `recommend.scoring` 1행, `area_market_metrics`(공개 읽기·service_role 쓰기), `refresh_area_market_metrics(오늘)`(service_role), `user_preferences`(본인만), `recommend_complexes(…)`(로그인 사용자) |
| DB(R1b) | `supabase/migrations/20261218000000_recommend_r1b.sql` | `recommend.scoring` 에 `turnover_min_households` 추가, `recommend_complexes` 교체(2개 이상만 시장 점수·100세대 미만 회전율 제외·응답 `marketCandidates`) |
| DB(최소 세대수) | `supabase/migrations/20261221000000_recommend_min_households.sql` | `recommend_filters_ok` 에 `min_households` 허용, `recommend_complexes` 7인자로 교체(`p_min_households`, 옛 6인자 삭제). 기본 300 은 앱 상수 `settings.ts` `DEFAULT_MIN_HOUSEHOLDS`(policy_rules 아님) |
| 갱신 cron | `supabase/scripts/schedule_market_metrics.sql` | 매일 08:00 KST, 이 실행에만 시간 제한 10분(DB 기본 2분, `20261219000000_market_metrics_timeout.sql`). 결과는 `ops_metrics` job `market_metrics` |
| 갱신 방식(BANB-152) | `supabase/migrations/20261227000000_market_metrics_batch.sql` | 단지 id 8묶음으로 나눠 임시 표를 묶음마다 비움(실행 중 DB 증가 약 +116MB → +23MB, 운영 사본 실측). 값이 바뀐 그룹 행만 UPDATE·새 그룹만 INSERT·그룹 아닌 행 DELETE. `computed_at` = 그 행 값이 마지막으로 바뀐 시각 |
| 정적 파일 | `public/geo/sigungu-adjacency-20261001.json`, `public/geo/stations-20260625.json` | 인접 구 표·근무지 역 목록. `scripts/recommend/build-geo.mjs` 로 한 번 만들어 커밋(API 호출 0건) |
| 계산 규칙(앱) | `src/lib/recommend/` | `settings.ts`(저장 형태·RPC 인자), `budget.ts`(시군구별 최대 매수가), `card.ts`(칩·문구·기여 막대), `geo.ts`(인접 구 계산) |
| 화면 | `src/screens/recommend/` | 시작 카드·질문 3단계·근무지 시트·결과·순서 시트·뺀 단지·설정 지우기 |
| 출퇴근 시간(BANB-134) | `supabase/functions/commute-time/` · `supabase/functions/_shared/commute.ts` · `supabase/migrations/20261220000000_api_daily_calls.sql` · `src/lib/recommend/commute.ts` | 위 5곳 카드 대중교통 시간(카카오맵, 표시만). 역 대표 좌표 `commute-time/station-points.json` 은 `build-geo.mjs` 가 같이 만든다 |

## 점수 설정 (`policy_rules` key `recommend.scoring`, region_scope `all`)

값을 바꾸면 다음 갱신(시장 지표)·다음 호출(추천)부터 반영된다. `checked_on` 은 비워 둔다(지도 "규제 기준일"에 안 섞이게).

| 키 | 기본값 | 뜻 |
|---|---|---|
| `market.current_months` / `thin_months` / `thin_min_trades` | 6 / 12 / 2 | 현재가 = 6개월 유효 거래 중앙값(없으면 12개월 안 마지막 거래, 12개월 2건 이상일 때). 12개월 2건 미만 = 거래 적음(가격 방어 빠짐) |
| `market.outlier` | months 12, min_samples 3, pct 20 | 계약일 앞 12개월(그날 제외) 유효 거래 3건 이상일 때 중앙값 ±20% 밖이면 이상치 |
| `market.peak_from` / `peak_half_cap_pct` | 2013-01-01 / 130 | 전고점 = 7년 원본(이상치 제외) 최고가와 그 앞 반기 요약 최고가(중앙값의 130% 넘으면 중앙값) 중 큰 값 |
| `turnover_min_group` | 10 | 회전율 백분위는 같은 평형 구간 후보끼리, 값 있는 후보가 10개 미만이면 전체 후보 기준 |
| `turnover_min_households` | 100 | 세대수(없으면 대장 세대수)가 이보다 적은 단지는 추천에서 회전율을 뺀다(R1b, 추정 기준). `area_market_metrics` 값은 그대로 두고 RPC 가 거른다. 키가 없으면 RPC 오류 |
| `facility` | 초등 300m 100 · 500m 60 / 마트 1km 100 · 2km 50 / 공원 500m 100 · 1km 50 | 그 밖 0. 병원은 1km 안 개수 백분위 |
| `station` | 도보 5분 100 · 10분 70 · 15분 40, 우회 1.3, 분당 67m | 도보 = max(1, ceil(직선거리 × 1.3 ÷ 67)) |
| `commute` / `region` | 같은 구 100 · 옆 구 60 / 고른 구 안 100 | 두 사람이면 낮은 쪽 |
| `weights` / `band` / `limit` | [4,3,2,1] / 10 / 100 | 선호 가중 평균 → 10점 구간 → 같은 구간 안 시장 지표 순, 100개 |

시장 점수는 세 항목 중 2개 이상 값이 있을 때만 매긴다(R1b, 코드 규칙). 상위 %·`후보 N개 중` 의 N 은 시장 점수 있는 후보 수다.

## 한계 (화면 "시장 지표란?"·PR 에 적음)

- 반기 요약(`area_type_halves`, 7년보다 오래된 거래)은 **직거래가 섞여 있다** — 수집 원본(`trades_history_staging`)에 직거래 칸이 없어 해제만 빼고 요약했다. 7년 안 원본은 직거래·해제를 뺀다.
- 세대수가 없는 단지(`households`·`ledger_households` 모두 없음)는 회전율이 빠진다. 운영 2026-12-04 기준 평형 60,896개 중 회전율 있는 평형 약 32,400개.
- 점수에 쓰는 거리는 모두 직선거리 추정이다(경로 API 는 카드 표시용 출퇴근 시간에만 쓴다, BANB-134).
- 역이 속한 구는 역 주소 기준(주소가 개편 전 이름이면 경계 파일 기준). 원본 주소가 틀린 역은 `build-geo.mjs` `SIGUNGU_FIXES` 로 고친다(미금역).

## 운영 적용 기록

| 일시(KST) | 이슈 | 내용 |
|---|---|---|
| 2026-12-04 16:28 | BANB-128 | `20261217000000_recommend.sql` 적용, 첫 갱신 142초, 60,896행, 5,376 kB, cron jobid 14 |
| 2026-12-04 16:46 | BANB-131 | `20261218000000_recommend_r1b.sql` 적용(`supabase db push`), `turnover_min_households` 100. 시장 점수 있는 평형 37,318 / 60,896(61.3%), RPC 후보 전체 936 / 873ms |
| 2026-12-05 11:55 | BANB-132 | 12-05 08:00 cron 이 DB 기본 제한 2분에 걸려 실패 → `20261219000000_market_metrics_timeout.sql` 적용(cron 명령에 `set local statement_timeout = '10min'`). 수동 갱신 134초(전고점 112초), 60,906행 |
| 2026-12-07 09:55 | BANB-134 | `20261220000000_api_daily_calls.sql` 적용(`supabase db push`), Edge Function `commute-time` 첫 배포(v1, verify_jwt = true). 적용 직후 `api_daily_calls` 0행 |
| 2026-12-07 16:30 | BANB-138 | `20261221000000_recommend_min_households.sql` 적용(`supabase db push`), `recommend_complexes` 오버로드 1개. `user_preferences` 1행(키 없음 → 앱이 300으로 읽음, 제약 위반 0). RPC 후보(평형, 다른 조건 없음): 300 기준 26,119 / 제한 없음 60,915, 300 응답 457ms(첫 콜드 호출 3,411ms) |

## 등록·확인

1. QA 통과 후 머지 직전: 마이그레이션 적용 → 첫 갱신을 한 번 직접 돌린다.
   `set statement_timeout = '10min';` 뒤에 `select public.log_ops_metric('market_metrics', null, (r ->> 'rows_written')::integer, 0, r) from (select public.refresh_area_market_metrics((now() at time zone 'Asia/Seoul')::date) as r) x;`
2. `supabase/scripts/schedule_market_metrics.sql` 실행(cron 등록).
3. 다음 날 08:10 KST 이후 확인: `cron.job_run_details` 성공 + `ops_metrics` 의 `market_metrics` 새 행(`upserted_count` = 값이 바뀌거나 새로 넣은 행 수, `detail.rows_unchanged`·`detail.ms`) + `max(area_market_metrics.computed_at)` 이 오늘(BANB-152 부터 바뀐 행만 오늘이 된다).
4. 실행 중 DB 크기: `detail.db_peak_bytes − detail.db_start_bytes` 가 50MB 아래인지 본다(`db_size_bytes` 는 함수가 끝난 뒤 같은 트랜잭션에서 잰 값).

## 출퇴근 시간 (BANB-134)

카카오맵 대중교통 길찾기(무료 하루 1,000건, 넘으면 `400 / -10`, 유료 설정 전에는 과금 없음). 앱 상한은 **하루 800건(KST, 실패 호출 포함)**. 비즈월렛·유료 설정은 하지 않는다.

- Edge Function `commute-time`(verify_jwt = true + 함수 안에서 사용자 토큰 확인 → anon 키만이면 401). secret `KAKAO_REST_KEY`(주소 좌표와 같은 키). 결과 시간은 DB 에 저장하지 않는다.
- 부르기 전에 `claim_api_call('kakao_transit', 서울 날짜, 800)` 로 1건 받는다(행 잠금이라 동시 요청도 800을 넘지 않음). 상한이면 부르지 않고 `cap`. `claim_api_call` 이 DB 오류면 부르지 않고 `error`(로그 `db_error: true`, 화면은 그 쌍만 숨기고 한도 안내 없음).
- `-10` 을 받으면 `mark_api_quota_exhausted` → 그날 남은 요청은 부르지 않고 `quota`. 다음 날(KST)은 0부터 다시 센다.
- 밤 0:00~5:30(KST)에는 부르지 않는다(`night`, DB 도 안 건드림).
- 로그(Edge Function Logs): 요청마다 `{"job":"commute_time","day":…,"pairs":…,"calls":…,"status":…,"errors":["HTTP 500","timeout",…]}` 한 줄. 키·URL·카카오 응답 원문·분은 남기지 않는다.

**호출 수 확인**

```sql
select day, calls, quota_exhausted_at from public.api_daily_calls where api = 'kakao_transit' order by day desc limit 14;
```

**상한·`-10` 대응**

- 화면은 시간 줄만 숨기고 `오늘은 출퇴근 시간 조회 한도를 다 써서 숨겼어요.` 를 보여 준다. 추천 결과·점수는 그대로라 급히 할 일은 없다.
- `calls` 가 자주 800에 닿으면: 쓰임새(사용자 수·칩 변경 횟수)를 보고 기획과 상위 개수·상한을 정한다. 1,000건을 넘기려면 유료 설정이 필요하므로 클라이언트 승인(비용) 없이 올리지 않는다.
- `quota_exhausted_at` 이 있는데 `calls` 가 800보다 훨씬 적으면: 같은 카카오 앱 키를 다른 곳에서 쓰는지(주소 좌표 `sync-complexes` 는 주소검색이라 쿼터가 다름) 카카오 개발자 콘솔 사용량을 확인한다.
- 그날만 다시 열어야 할 때(예: 카카오 쪽 일시 오류로 잘못 멈춤): `update public.api_daily_calls set quota_exhausted_at = null where api = 'kakao_transit' and day = (now() at time zone 'Asia/Seoul')::date;`

**배포(QA 통과 후 머지 직전)**: 마이그레이션 적용(`supabase db push`) → `supabase functions deploy commute-time` → 추천 화면에서 1회 조회 → 위 SQL 로 `calls` 가 늘었는지 확인.

## 정적 파일 다시 만들기

경계 파일(`sigungu-boundary-*.json`)이나 역사정보 파일이 바뀌었을 때만.

```
psql -At -c "select json_agg(json_build_object('code',code,'sido',sido_name,'sigungu',sigungu_name) order by code) from sigungu_codes where is_collected and is_active" > .cache/location/sigungu-names.json
node scripts/recommend/build-geo.mjs
```

파일 이름(기준일)이 바뀌면 `src/lib/repo.ts` 의 `STATIONS_URL`·`ADJACENCY_URL`, `src/lib/recommend/geo.test.ts` 경로도 바꾼다.

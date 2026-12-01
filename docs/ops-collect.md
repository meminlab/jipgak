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
- `ops_metrics.db_size_bytes`에 호출마다 DB 용량이 남는다. 화면 표시와 350MB 경고는 BANB-71이 맡는다.

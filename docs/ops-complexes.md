## 단지 동기화·매칭·좌표 운영 (BANB-67)

명세 3절의 단지정보(K-apt)·단지 연결·좌표를 어떻게 돌리는지 정리한다. 값(키·비밀)은 이 문서·커밋·댓글에 쓰지 않는다.

### 구성
| 무엇 | 어디 | 하는 일 |
|---|---|---|
| `sync-complexes` Edge Function | `supabase/functions/sync-complexes` | K-apt 동기화 → 매칭 → 카카오 좌표 변환 (`auto` 모드가 세 단계를 차례로) |
| 응답 해석(순수 함수) | `supabase/functions/_shared/kapt.ts`, `kakao.ts` | K-apt JSON·게이트웨이 오류 분류, 지번 읽기, 주차 합산 / 카카오 주소 후보·응답 해석. 단위 테스트 있음 |
| DB | `supabase/migrations/20261202000000_complex_sync.sql` (+ `20261209000000_heating_type.sql`) | `kapt_complexes`(K-apt 원본) + `upsert_kapt_list` / `upsert_kapt_info` / `save_kapt_heating` / `match_complexes` / `complexes_to_geocode` / `save_geocodes` (service_role 전용) |
| cron | `supabase/scripts/schedule_sync_complexes.sql` | 10분마다 `auto` (할 일이 없으면 바로 끝남) |

### 사용하는 API (2026-12-01 실제 응답으로 확인)
| 용도 | 엔드포인트 | 호출 수 |
|---|---|---|
| 단지 목록 | `AptListService4/getSigunguAptList4?sigunguCode=` (JSON) | 시군구 83개 × 1쪽 = 월 83회 |
| 기본 정보 | `AptBasisInfoServiceV5/getAphusBassInfoV5?kaptCode=` | 단지마다 월 1회 (수도권 10,255개) |
| 상세 정보(주차) | `AptBasisInfoServiceV5/getAphusDtlInfoV5?kaptCode=` | 단지마다 월 1회 |
| 좌표 | 카카오 `v2/local/search/address.json` (`analyze_type=exact`) | 단지당 1회(후보 주소 최대 4개) |
- 이전 버전(`AptListService2·3`, `AptBasisInfoServiceV3·V4`)은 "서비스가 없거나 폐기됨"(12)이다.
- K-apt 시군구 코드는 신설 코드(화성 41591~41597, 부천 41192~41196, 인천 28125·28155·28275·28290)로만 조회되고, 구 코드는 0건이다. 실거래와 같다.

### 필드
| complexes 컬럼 | K-apt 필드 |
|---|---|
| `approved_on` 사용승인일 | 기본 `kaptUsedate` (YYYYMMDD) |
| `households` 세대수 | 기본 `kaptdaCnt` (0이면 `hoCnt`) |
| `buildings` 동수 | 기본 `kaptDongCnt` |
| `hallway_type` 복도유형 | 기본 `codeHallNm` (계단식/복도식/혼합식/기타) |
| `heating_type` 난방 | 기본 `codeHeatNm` (지역난방/개별난방/중앙난방). 앞뒤 공백만 정리, 빈 값 null (BANB-94) |
| `parking_spaces` 주차 | **상세 `kaptdPcnt`(지상) + `kaptdPcntu`(지하)** — 문자열 숫자, 둘 다 비면 null |
| `builder` 시공사 | 기본 `kaptBcompany` |
| (매칭용) 지번 | 기본 `kaptAddr` "… 대치동 316 은마"에서 읽음. 본번만 있으면 "73-" 형태 |
| (좌표용) 도로명 | 기본 `doroJuso` |
- **방·화장실 수 필드는 없다.** 기본·상세 응답 전체 필드를 확인했다. 면적 관련은 `kaptMparea60/85/135/136`(면적 구간별 세대수)과 `privArea`(전용면적 합계)뿐이다. 명세대로 직접 입력한다.

### 매칭 규칙 (`match_complexes`)
1. 같은 법정동(시군구+읍면동 코드) + 같은 본번·부번(산 번지 구분) → `matched_jibun`. 후보가 여럿이면 이름이 같은 후보.
2. 같은 법정동 안에서 이름이 같음 → `matched_name`. 후보가 하나로 정해질 때만(정확히 같은 이름 1개, 또는 그런 이름 없이 변형이 겹치는 후보 1개). 여럿이면 `unmatched`
3. 실패 → `unmatched`
- "이름이 같다" = 이름 변형 집합(`complex_name_variants`)이 하나라도 겹친다. 정확히 같은 이름이 있으면 먼저 고른다.
  - 기본 정규화: 소문자, "아파트" 삭제, 공백·괄호·구두점 삭제(괄호 안 글자는 남김)
  - 변형: 괄호 안 글자 삭제("신당남산타운(분양)" = "신당남산타운"), 앞의 동 이름 떼기("논현쌍용" = "쌍용"), 숫자 뒤 "차·단지" 삭제("주공2" = "월계주공2단지")
  - 명세의 "공백·아파트·괄호 제거"를 넓힌 개발 판단이다. 실데이터에서 찾은 불일치 유형을 넣었다.
- 본번 0(인천 등 블록 지번 "가-")은 1)을 건너뛴다.
- 매번 전체를 다시 계산하고 바뀐 행만 고친다(1.3만 단지 약 0.3초). 규칙을 고치면 다음 실행에 전부 반영된다.
- K-apt 정보를 받은 호출마다 바로 매칭한다. 동기화가 며칠 걸려도 받은 단지부터 단지정보가 채워진다. 새 실거래 단지(pending)는 10분마다 매칭된다.
- K-apt 1개에 실거래 단지 여러 개가 연결될 수 있다(실거래가 한 단지를 aptSeq 여러 개로 나누는 경우). 그래서 `complexes.kapt_code` 유니크를 풀었다.

### 매칭률 실측 (2026-12-01, 로컬)
- 실거래 단지: 운영 DB 의 `complexes` 사본 12,991개(7년 적재 진행 중이던 시점). K-apt: 수도권 목록 10,255개 전부 + 표본 5개 시군구의 기본·상세 1,052개 전부.
| 표본 시군구 | 실거래 단지 | 지번 | 이름 | 실패 | 매칭률 |
|---|---|---|---|---|---|
| 강남구 | 302 | 162 | 18 | 122 | 59.6% |
| 노원구 | 259 | 199 | 5 | 55 | 78.8% |
| 성남시 분당구 | 188 | 150 | 8 | 30 | 84.0% |
| 화성시 동탄구 | 140 | 93 | 23 | 24 | 82.9% |
| 인천 연수구 | 189 | 155 | 8 | 26 | 86.2% |
| **합계** | **1,078** | **759** | **62** | **257** | **76.2%** |
- 실패의 대부분은 K-apt 에 없는 소규모 단지로 보인다. 실패 267개(변형 규칙 넣기 전) 중 같은 번지에 연결 안 된 K-apt 단지가 있는 경우는 28개뿐이었다 [추정: K-apt 는 의무관리 대상(150세대 이상 등)만 있음].
- 강남구가 낮은 것도 같은 이유로 보인다(소규모 단지 비중이 큼) [추정].
- 표본 K-apt 1,052개 중 787개(74.8%)가 실거래 단지와 연결됐다.
- 오연결 가능성: 신도시 큰 필지에 단지 두 개가 같은 번지로 등록된 경우 다른 단지에 붙을 수 있다(예: "호반베르디움센트럴포레" ↔ "동탄 호반써밋포레", 같은 494번지). 표본에서 눈에 띈 것은 이 1건이다.
- K-apt 값 빈칸(표본 1,052개): 주차 39, 지번 못 읽음 32, 복도유형 10, 사용승인일 7, 세대수 6.
- 수도권 전체 매칭률은 운영 첫 동기화가 끝난 뒤 아래 "진행 상태 보기" 쿼리로 잰다.

### 난방 재조회 (BANB-94, 한 번만)
- 난방 컬럼(`20261209000000_heating_type`)이 생기기 전에 받은 단지는 `heating_type`이 비어 있다. 새로 받는 단지는 월 동기화가 바로 저장한다.
- **그달 K-apt 동기화가 끝난 뒤**(`kapt_sync`에 `complete: true`) `auto`/`kapt` 호출이 이어서 한다. `heating_type`이 null인 단지의 **기본정보만** 다시 받는다(상세 호출 없음, 단지당 1회).
- `save_kapt_heating()`이 `heating_type`만 바꾼다. `info_synced_at`은 그대로라 월 회차 판단은 바뀌지 않는다. 받은 만큼 `match_complexes`가 `complexes`로 복사한다.
- 기록: `ops_metrics` job `kapt_sync`, `detail.run = 'heating-backfill'`. 같은 job이라 `basis` 하루 상한(8,000건)을 월 동기화와 함께 센다.
  - `cursor` = 마지막으로 끝낸 단지 코드. 다음 호출은 그 뒤부터 이어서 한다. K-apt에 난방 값이 없는 단지(`no_value`)를 다시 부르지 않는다.
  - 일시 오류(04 등)로 못 받은 단지가 나오면 cursor를 그 앞에서 멈춰 다음 호출에서 다시 받는다. 그 뒤 단지 중 값을 채운 단지는 다시 부르지 않는다.
  - cursor 뒤에 남은 단지가 없으면 `complete: true`로 끝나고 다시 돌지 않는다.
- 호출 수: 단지 약 1만 × 1회 ≈ 1만 건(재시도 포함하면 조금 더) → 하루 8,000건 상한 안에서 약 2일.
```sql
-- 재조회 진행·날짜별 basis 호출 수(실패 포함)
select (recorded_at at time zone 'Asia/Seoul')::date d, detail->>'run' run, count(*) n,
       sum((detail->'calls_by_api'->>'basis')::int) basis, sum((detail->>'saved')::int) saved,
       sum((detail->>'no_value')::int) no_value, bool_or((detail->>'complete')::boolean) complete
from ops_metrics where job = 'kapt_sync' group by 1, 2 order by 1, 2;
-- 값 분포(지역·개별·중앙·그 밖·없음)
select case when heating_type in ('지역난방','개별난방','중앙난방') then heating_type
            when heating_type is null then '(없음)' else '그 밖: ' || heating_type end v, count(*)
from kapt_complexes where info_synced_at is not null group by 1 order by 2 desc;
```

### 오류 처리
- **K-apt 게이트웨이는 빨리 부르면 몇 분 동안 모든 요청에 04(HTTP_ERROR)를 돌려준다.** 2026-12-01 실측:
  - 60ms·0.3초 간격: 80~100회쯤 뒤 수 분간 전부 04
  - 1초 간격 90회: 69% 성공, 끊김 없음 → **호출 간격 1.2초**로 둔다. 함수로 1.2초 간격 86회 호출 시 04 0건(단지 43개).
  - 04 는 간격을 두고 다시 보내면 대개 성공한다.
  - 한 요청은 최대 8번 다시 보낸다. 그래도 안 되면 그 단지는 다음 호출로 미룬다.
  - 연속 3건(목록·단지 합산)을 못 받으면 상위 장애로 보고 멈추고(`stopped=upstream`), 15분 동안 K-apt 단계를 건너뛴다.
- 처리량: 단지 1개 = 2회 호출 ≈ 2.5초. 호출 1번(auto, 좌표 몫 40초 제외 약 70초)에 약 27개 → 하루 약 3,900개 → **첫 동기화(1만 단지)는 약 3일** 걸린다. 받은 단지부터 바로 매칭된다.
- 한도 초과(22)·인증 오류(20·30~32·12)는 멈추고 그날(서울 기준)은 다시 시도하지 않는다. 카카오 401/403·429도 같다.

### 하루 호출 상한 (클라이언트 지시 2026-12-01)
- 개발계정 한도는 API별 하루 10,000건이고 **실패 호출도 세어진다고 본다.** 그래서 API별 하루 **8,000건(80%)**을 상한으로 둔다(`KAPT_DAILY_CAP`).
  - `list` = `AptListService4`, `basis` = `AptBasisInfoServiceV5`(기본+상세를 한 API 로 보고 합산)
- 호출할 때마다 API별로 센다(재시도·실패 포함). 기록은 `ops_metrics.detail.calls_by_api`, 남은 수는 `remaining_today`.
- 함수가 시작할 때 오늘(서울) `kapt_sync` 기록의 `calls_by_api`를 더해 남은 수를 구한다. 상한에 닿으면 `stopped=daily_cap`으로 멈추고 그날은 다시 시도하지 않는다. 다음 날 남은 단지부터 이어 받는다.
- 첫 동기화(1만 단지 × 2회 ≈ 2만 건)는 하루 8,000건 안에서 약 3일에 나눠 받는다. 처리량(하루 약 3,900단지 ≈ 7,800건)과 상한이 비슷하다.
- **주의:** 함수 밖에서 같은 키로 부른 호출(로컬 테스트 등)은 세지 못한다. 그런 날은 `{"dailyCap": 남은 수}`로 낮춰 부르거나 다음 날 시작한다.

### 장애 기록: 매칭 statement timeout (2026-12-02)
- 증상: 12:00 KST부터 `sync-complexes`가 매번 500(`match_complexes: canceling statement due to statement timeout`). cron 기록은 `succeeded`라 정상처럼 보였다.
- 원인: PostgREST 호출은 8초 제한(`authenticator`의 `statement_timeout`)을 받는다. 매칭할 때마다 이름 변형을 전체 단지에 새로 계산했다(운영 실측 5.8초 + 3.1초). 플래너는 매칭 결과 조인에 중첩 루프를 골랐다(1.1억 비교).
- 영향: K-apt 기본·상세 수집은 계속 됐다(매칭 전에 저장됨). 매칭 오류로 요청이 끝나서 **좌표 단계가 09:11 이후 멈췄고**, `complexes`는 전부 `pending`으로 남았다.
- 수정(`20261206000000_complex_match_perf`):
  - 이름 키·변형을 컬럼에 저장한다(이름이 바뀔 때만 트리거가 계산).
  - 함수 안에서 `enable_nestloop=off`로 해시 조인을 고정한다.
  - 한 번에 1,000행씩 나눠 갱신한다(`more=true`면 Edge Function이 다시 부름).
  - Edge Function은 단계마다 오류를 따로 잡는다. 한 단계가 실패해도 다음 단계는 돌고, 응답만 500으로 돌려준다.
- 운영 사본 로컬 실측: 변경 없는 실행 2.3초 → 0.09초, 1,000행 갱신 실행 약 0.1초. 운영은 로컬보다 약 4.5배 느리다.

### 점검: cron 이 succeeded 여도 함수가 실패할 수 있다
`cron.job_run_details`의 `succeeded`는 "HTTP 요청을 보냈다"는 뜻일 뿐이다. 함수 결과는 `net._http_response`(pg_net, 기본 6시간 보관)와 `ops_metrics`로 본다.
```sql
-- 최근 6시간 응답 코드(500 이 있으면 본문 확인)
select status_code, count(*) from net._http_response where created > now() - interval '6 hours' group by 1;
select created at time zone 'Asia/Seoul' as at, status_code, left(content, 200)
from net._http_response where status_code <> 200 order by id desc limit 10;
-- 함수가 남긴 오류(6시간보다 오래된 것도 남음)
select job, recorded_at at time zone 'Asia/Seoul', detail->>'stopped', left(detail->>'failed', 200)
from ops_metrics where job in ('kapt_sync','geocode','complex_match')
  and (error_count > 0 or detail->>'stopped' in ('error','auth','limit','daily_cap','upstream')) order by id desc limit 10;
-- 단계가 멈췄는지: 마지막 기록 시각
select job, max(recorded_at) at time zone 'Asia/Seoul' from ops_metrics where job in ('kapt_sync','geocode','complex_match') group by 1;
```

### 진행 상태 보기
```sql
select job, recorded_at, error_count, detail->>'run' run, detail->>'stopped' stopped,
       detail->>'info_saved' saved, detail->>'calls' calls, detail->>'transient_errors' e04, detail->'match' match
from ops_metrics where job in ('kapt_sync', 'complex_match', 'geocode') order by id desc limit 20;

select match_status, count(*), count(lat) as with_coords from complexes group by 1;
```

### 처음 배포 (QA 통과 후, 머지 직전)
1. 마이그레이션 적용: `supabase db push` (운영 DB)
2. 함수 배포: `supabase functions deploy sync-complexes` (`DATA_GO_KR_KEY`·`KAKAO_REST_KEY`·`CRON_SECRET`은 이미 등록됨)
3. Vault 비밀 1개(`sync_complexes_url`) 등록 후 `supabase/scripts/schedule_sync_complexes.sql` 실행
4. 첫 달 동기화가 끝나면(`kapt_sync` 에 `complete: true`) 위 쿼리로 매칭률·좌표 성공률을 본다.

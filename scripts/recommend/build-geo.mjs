#!/usr/bin/env node
// 추천 출퇴근 지역 기준용 정적 파일 만들기(BANB-128). 한 번 만들어 커밋하고, 경계·역 원본이 바뀔 때만 다시 돌린다.
//
//   node scripts/recommend/build-geo.mjs [--cache .cache/location]
//
// 준비: <cache>/stations.xlsx(입지 지표 스크립트가 받는 파일) + <cache>/sigungu-names.json(수집 시군구 이름, DB 에서 한 번 뽑는다)
//   psql -At -c "select json_agg(json_build_object('code',code,'sido',sido_name,'sigungu',sigungu_name) order by code)
//                 from sigungu_codes where is_collected and is_active" > .cache/location/sigungu-names.json
//
// 만드는 것 (public/geo/)
//   sigungu-adjacency-<경계 기준일>.json : 시군구 코드 → 인접 시군구 코드(경계를 200m 이상 선으로 공유, 대칭)
//   stations-<역 기준일>.json            : 근무지 역 고르기 목록 [{id, name, lines, sigungu}] — 수집 시군구 안 역만
// 만드는 것 (supabase/functions/commute-time/)
//   station-points.json                  : 역 ID → 대표 좌표 [위도, 경도](묶은 원본 좌표 평균, BANB-134). 출퇴근 시간 Edge Function 이
//                                          역 ID 로 도착지를 찾는다(브라우저가 좌표를 보내지 않게). 브라우저 번들에는 안 들어간다.
//
// - 경계: public/geo/sigungu-boundary-20261001.json(지도 규제 레이어와 같은 파일). 계산 규칙은 src/lib/recommend/geo.ts.
// - 역: 국가철도공단 역사정보 파일(.cache/location/stations.xlsx, scripts/location/compute.mjs 가 받는 파일과 같음, API 호출 0건).
//   묶기·노선 이름은 입지 지표와 같은 함수(src/lib/location/geo.ts groupStations). 역 ID = 묶인 역들의 역번호 중 가장 작은 값.
//   역이 속한 구 = ① 역 주소(역사도로명주소)의 시·도 + 시군구 이름이 수집 시군구 이름과 정확히 맞으면 그 구(경계 파일은 단순화돼 있어
//   구 경계 위 역 — 강남역 등 — 이 옆 구로 잡히는 일을 막는다) ② 안 맞으면(주소가 개편 전 이름: 인천 중·동·서구, 화성시 등)
//   묶인 좌표가 들어 있는 시군구 ③ 그래도 없으면 목록에서 뺀다. 원본 주소가 틀린 역은 SIGUNGU_FIXES 로 고친다.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { readFirstSheet } from '../location/xlsx.mjs'
import { groupStations, stationKey, validPoint } from '../../src/lib/location/geo.ts'
import { adjacencyOf, centerOf, sharedBorderLengths, sigunguAt, MIN_SHARED_M } from '../../src/lib/recommend/geo.ts'

const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const CACHE = resolve(opt('cache', '.cache/location'))
const BOUNDARY = 'public/geo/sigungu-boundary-20261001.json'

/** scripts/location/compute.mjs 와 같은 값(운행 중단 노선·알려진 좌표 오류). 그쪽을 바꾸면 여기도 바꾼다 */
const EXCLUDED_LINES = new Set(['자기부상철도'])
const COORD_FIXES = [
  { name: '이촌(국립중앙박물관)', line: '4호선', from: { lat: 37.52919, lng: 126.9679818 }, to: { lat: 37.522476, lng: 126.973816 } },
]

/** 원본 주소가 틀린 역(역번호 → 시군구). 미금역(신분당선)은 성남시 분당구 구미동인데 원본 주소가 수정구 */
const SIGUNGU_FIXES = { 1858: '41135' }

const boundary = JSON.parse(readFileSync(BOUNDARY, 'utf8'))
const features = boundary.features
const basis = String(boundary.basis_date).replaceAll('-', '')

// 1) 인접 구
const adjacency = adjacencyOf(features)
const shared = sharedBorderLengths(features)
const short = [...shared].filter(([, len]) => len > 0 && len < MIN_SHARED_M)
const adjOut = {
  basis_date: boundary.basis_date,
  source: `${BOUNDARY} 에서 계산(scripts/recommend/build-geo.mjs). 경계를 ${MIN_SHARED_M}m 이상 선으로 공유하면 인접(강 건너 포함), 꼭짓점만 닿거나 ${MIN_SHARED_M}m 미만이면 아님`,
  attribution: boundary.attribution,
  adjacency,
}
writeFileSync(`public/geo/sigungu-adjacency-${basis}.json`, JSON.stringify(adjOut) + '\n')
const pairs = Object.values(adjacency).reduce((s, a) => s + a.length, 0) / 2
console.log(`인접 구: ${features.length}곳, 인접 쌍 ${pairs}개, ${MIN_SHARED_M}m 미만이라 뺀 쌍 ${short.length}개`)
for (const [k, len] of short) console.log(`  뺌 ${k} ${len.toFixed(0)}m`)

// 2) 역
const rows = readFirstSheet(readFileSync(resolve(CACHE, 'stations.xlsx')))
const head = rows[0].map((h) => String(h ?? '').trim())
const col = (name) => {
  const i = head.indexOf(name)
  if (i < 0) throw new Error(`역사정보: '${name}' 칸이 없어요 (${head.join(', ')})`)
  return i
}
const [iCode, iName, iLine, iLat, iLng, iDate, iAddr] = ['역번호', '역사명', '노선명', '역위도', '역경도', '데이터기준일자', '역사도로명주소'].map(col)
// 주소 앞부분 → 시군구 코드. 시·도 이름은 줄임말(서울시·경기)도 받는다
const SIDO_ALIASES = { 서울특별시: ['서울특별시', '서울시', '서울'], 인천광역시: ['인천광역시', '인천시', '인천'], 경기도: ['경기도', '경기'] }
const names = JSON.parse(readFileSync(resolve(CACHE, 'sigungu-names.json'), 'utf8'))
const collected = new Set(features.map((f) => f.properties.code))
const byName = new Map()
for (const n of names) {
  if (!collected.has(n.code)) continue
  for (const sido of SIDO_ALIASES[n.sido] ?? [n.sido]) byName.set(`${sido} ${n.sigungu}`, n.code)
}
/** 주소 → 시군구 코드(시·도 + 시군구 1~2단어가 정확히 맞을 때만) */
const sigunguOfAddress = (addr) => {
  const w = String(addr ?? '').trim().split(/\s+/)
  return byName.get(w.slice(0, 3).join(' ')) ?? byName.get(w.slice(0, 2).join(' ')) ?? null
}
const excelDate = (v) => {
  if (typeof v === 'number') return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10)
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(String(v ?? '').trim())
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}
const raw = []
const dates = []
for (const r of rows.slice(1)) {
  if (!r || !r[iName]) continue
  const line = String(r[iLine] ?? '').trim()
  if (EXCLUDED_LINES.has(line)) continue
  let p = validPoint(r[iLat], r[iLng])
  if (!p) continue
  const name = String(r[iName]).trim()
  const fix = COORD_FIXES.find((f) => f.name === name && f.line === line)
  if (fix && Math.abs(p.lat - fix.from.lat) < 1e-6 && Math.abs(p.lng - fix.from.lng) < 1e-6) p = { ...fix.to }
  const code = String(r[iCode] ?? '').trim().toUpperCase()
  if (!/^[A-Z0-9]{2,8}$/.test(code)) throw new Error(`역번호 형식이 달라요: ${name} ${line} '${code}'`)
  raw.push({ name, line, code, ...p, addrSigungu: sigunguOfAddress(r[iAddr]) })
  dates.push(excelDate(r[iDate]))
}
const stationDate = dates.filter(Boolean).sort().at(-1)
const groups = groupStations(raw)
const stations = []
const points = {}
let outside = 0
let byAddress = 0
let byPolygon = 0
const disagree = []
for (const g of groups) {
  const key = stationKey(g.name)
  const members = raw.filter((s) => stationKey(s.name) === key && g.members.some((m) => m.lat === s.lat && m.lng === s.lng))
  const codes = members.map((s) => s.code).sort()
  let polygon = null
  for (const m of g.members) {
    polygon = sigunguAt(features, m.lng, m.lat)
    if (polygon) break
  }
  const address = members.map((m) => SIGUNGU_FIXES[m.code] ?? m.addrSigungu).find(Boolean) ?? null
  const sigungu = address ?? polygon
  if (!sigungu) {
    outside++
    continue
  }
  if (address) byAddress++
  else byPolygon++
  if (address && polygon && address !== polygon) disagree.push(`${g.name}(${codes[0]}) 주소 ${address} · 경계 ${polygon}`)
  stations.push({ id: codes[0], name: g.name, lines: g.lines, sigungu })
  const c = centerOf(g.members)
  points[codes[0]] = [c.lat, c.lng]
}
stations.sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.id.localeCompare(b.id))
const ids = new Set()
for (const s of stations) {
  if (ids.has(s.id)) throw new Error(`역 ID 가 겹쳐요: ${s.id}`)
  ids.add(s.id)
}
const stOut = {
  basis_date: stationDate,
  source: '국가철도공단 도시광역철도 역사정보(공공데이터포털 15013205, 철도산업정보센터 파일 id=32). 입지 지표와 같은 묶기(이름 + 500m). 수집 시군구 안 역만',
  license: '공공데이터포털 표기 "이용허락범위 제한 없음"',
  stations,
}
const stFile = `public/geo/stations-${stationDate.replaceAll('-', '')}.json`
writeFileSync(stFile, JSON.stringify(stOut) + '\n')
console.log(`역: 원본 ${raw.length}행 → 묶음 ${groups.length}곳 → 수집 시군구 안 ${stations.length}곳(주소 ${byAddress} · 경계 ${byPolygon}, 밖 ${outside}곳 뺌) → ${stFile}`)
for (const d of disagree) console.log(`  주소와 경계가 다름 → 주소: ${d}`)

// 3) 역 대표 좌표(출퇴근 시간 Edge Function 용, BANB-134)
const ptOut = {
  basis_date: stationDate,
  source: `${stFile} 와 같은 묶음. 대표 좌표 = 묶은 원본 좌표 평균(소수 6자리). 국가철도공단 도시광역철도 역사정보`,
  points: Object.fromEntries(stations.map((s) => [s.id, points[s.id]])),
}
writeFileSync('supabase/functions/commute-time/station-points.json', JSON.stringify(ptOut) + '\n')
console.log(`역 대표 좌표: ${Object.keys(ptOut.points).length}곳 → supabase/functions/commute-time/station-points.json`)

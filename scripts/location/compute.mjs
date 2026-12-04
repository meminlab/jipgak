#!/usr/bin/env node
// 입지 지표 계산(BANB-113 A1a): 공공데이터 파일 → 단지별 가장 가까운 역·초·중학교·공원, 1km 안 역 수 → complex_location_metrics.
// 사용법·출처·주기는 docs/ops-location.md. 원본 시설 목록은 DB에 넣지 않고, 받은 파일은 .cache/location/ 에만 둔다(커밋 안 함).
//
//   JIPGAK_DB_URL=postgresql://… node scripts/location/compute.mjs [--dry-run] [--refresh] [--groups station,school,park]
//
// - 파일 다운로드는 공공데이터포털·철도산업정보센터 파일 받기라 API 키·일일 한도와 무관하다(API 호출 0건).
// - 계산 규칙은 src/lib/location/geo.ts(앱과 같은 함수). 거리는 m 정수 반올림해 저장한다.
// - 저장은 save_location_metrics(p_groups 묶음 칸만 덮어씀) — 다시 돌려도 단지당 1행, A1b 칸은 지워지지 않는다.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readFirstSheet } from './xlsx.mjs'
import { groupStations, nearestWithin, stationMetrics, validPoint } from '../../src/lib/location/geo.ts'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const DRY = flag('dry-run')
const REFRESH = flag('refresh')
const GROUPS = opt('groups', 'station,school,park').split(',').map((s) => s.trim()).filter(Boolean)
const CACHE = resolve(opt('cache', '.cache/location'))
const CHUNK = 1000
for (const g of GROUPS) if (!['station', 'school', 'park'].includes(g)) throw new Error(`--groups: ${g} 는 A1a 묶음이 아니에요(station·school·park)`)

const UA = { 'User-Agent': 'Mozilla/5.0 (jipgak location metrics)' }
const PARK_MIN_M2 = 10_000
/** 운행하지 않는 노선(원본에 남아 있어도 뺀다) [확인 필요: 인천공항 자기부상철도 2022-09 운행 중단] */
const EXCLUDED_LINES = new Set(['자기부상철도'])
/**
 * 원본 좌표 보정(알려진 오류만). 원본 좌표가 `from` 과 같을 때만 `to` 로 바꾼다 — 원본이 고쳐지면 건너뛰고 알린다.
 * - 4호선 이촌: 신용산역 좌표(37.52919, 126.96798)가 복사돼 있음 → 같은 역인 경원선 이촌역 좌표(QA BANB-113 결함 3)
 */
const COORD_FIXES = [{ name: '이촌(국립중앙박물관)', line: '4호선', from: { lat: 37.52919, lng: 126.9679818 }, to: { lat: 37.522476, lng: 126.973816 } }]

// ---------------------------------------------------------------------------
// 1. 파일 받기
// ---------------------------------------------------------------------------
const SOURCES = {
  station: {
    file: 'stations.xlsx',
    // 국가철도공단 도시광역철도 역사정보(공공데이터포털 15013205 → 파일 15093755 → 철도산업정보센터 id=32)
    url: 'https://data.kric.go.kr/rips/dataset/download.file?type=filedata&id=32&operation=1',
  },
  school: { file: 'schools.json', stdPk: '15021148' }, // 전국초중등학교위치표준데이터
  park: { file: 'parks.json', stdPk: '15012890' }, // 전국도시공원정보표준데이터
}

async function getBuffer(url) {
  const res = await fetch(url, { headers: UA })
  if (!res.ok) throw new Error(`다운로드 실패 ${res.status}: ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

/** 공공데이터포털 표준데이터 전체 받기(포털 화면의 JSON 다운로드와 같은 경로, 1만 행씩) */
async function downloadStandard(pk) {
  const col = JSON.parse((await getBuffer(`https://www.data.go.kr/download/columList.json?pk=${pk}&ext=JSON`)).toString('utf8'))
  const { colNmList, svcTableNm } = col.tableVO
  const total = col.totalCount
  const rows = []
  for (let page = 1; (page - 1) * 10000 < total; page++) {
    const q = new URLSearchParams({ publicDataPk: pk, totalCount: String(total), svcTableNm, perPage: '10000', page: String(page) })
    for (const c of colNmList) q.append('colNmList', c)
    const part = JSON.parse((await getBuffer(`https://www.data.go.kr/download/standard.json?${q}`)).toString('utf8'))
    if (!Array.isArray(part)) throw new Error(`표준데이터 ${pk} ${page}쪽 형식 오류`)
    rows.push(...part)
  }
  if (rows.length !== total) throw new Error(`표준데이터 ${pk}: ${total}행 중 ${rows.length}행만 받음`)
  return rows
}

async function ensureFile(group) {
  const s = SOURCES[group]
  const path = join(CACHE, s.file)
  if (existsSync(path) && !REFRESH) return path
  console.log(`· ${group} 파일 받는 중…`)
  if (s.url) writeFileSync(path, await getBuffer(s.url))
  else writeFileSync(path, JSON.stringify(await downloadStandard(s.stdPk)))
  return path
}

// ---------------------------------------------------------------------------
// 2. 원본 → 시설 목록(좌표 검사, 조건 거르기) + 원본 기준일
// ---------------------------------------------------------------------------
const excelDate = (v) => {
  if (typeof v === 'number') return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10)
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(String(v ?? '').trim())
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}
const maxDate = (dates) => dates.filter(Boolean).sort().at(-1) ?? null

function loadStations(path) {
  const rows = readFirstSheet(readFileSync(path))
  const head = rows[0].map((h) => String(h ?? '').trim())
  const idx = (name) => {
    const i = head.indexOf(name)
    if (i < 0) throw new Error(`역사정보: '${name}' 칸이 없어요 (${head.join(', ')})`)
    return i
  }
  const [iName, iLine, iLat, iLng, iDate] = ['역사명', '노선명', '역위도', '역경도', '데이터기준일자'].map(idx)
  const stats = { rows: rows.length - 1, badCoord: 0, excluded: 0, coordFixed: 0 }
  const pending = new Set(COORD_FIXES)
  const raw = []
  const dates = []
  for (const r of rows.slice(1)) {
    if (!r || !r[iName]) continue
    const line = String(r[iLine] ?? '').trim()
    if (EXCLUDED_LINES.has(line)) {
      stats.excluded++
      continue
    }
    let p = validPoint(r[iLat], r[iLng])
    if (!p) {
      stats.badCoord++
      continue
    }
    const fix = COORD_FIXES.find((f) => f.name === String(r[iName]).trim() && f.line === line)
    if (fix) {
      pending.delete(fix)
      if (Math.abs(p.lat - fix.from.lat) < 1e-6 && Math.abs(p.lng - fix.from.lng) < 1e-6) {
        p = { ...fix.to }
        stats.coordFixed++
      } else console.warn(`! 좌표 보정 건너뜀(원본이 바뀜): ${fix.name} ${fix.line} — COORD_FIXES 를 확인하세요`)
    }
    raw.push({ name: String(r[iName]), line, ...p })
    dates.push(excelDate(r[iDate]))
  }
  for (const f of pending) console.warn(`! 좌표 보정 대상이 원본에 없음: ${f.name} ${f.line} — COORD_FIXES 를 확인하세요`)
  const stations = groupStations(raw)
  return { items: stations, date: maxDate(dates), stats: { ...stats, used: raw.length, grouped: stations.length } }
}

function loadSchools(path) {
  const rows = JSON.parse(readFileSync(path, 'utf8'))
  const stats = { rows: rows.length, notOperating: 0, badCoord: 0 }
  const elementary = []
  const middle = []
  for (const r of rows) {
    if (r.SCHOOL_SE !== '초등학교' && r.SCHOOL_SE !== '중학교') continue
    if (r.OPER_STTUS !== '운영') {
      stats.notOperating++
      continue
    }
    const p = validPoint(r.LATITUDE, r.LONGITUDE)
    if (!p) {
      stats.badCoord++
      continue
    }
    ;(r.SCHOOL_SE === '초등학교' ? elementary : middle).push({ name: String(r.SCHOOL_NM).trim(), ...p })
  }
  return { elementary, middle, date: maxDate(rows.map((r) => excelDate(r.REFERENCE_DATE))), stats: { ...stats, elementary: elementary.length, middle: middle.length } }
}

function loadParks(path) {
  const rows = JSON.parse(readFileSync(path, 'utf8'))
  const stats = { rows: rows.length, small: 0, badCoord: 0 }
  const parks = []
  for (const r of rows) {
    const area = Number(r.PARK_AR)
    if (!(area >= PARK_MIN_M2)) {
      stats.small++
      continue
    }
    const p = validPoint(r.LATITUDE, r.LONGITUDE)
    if (!p) {
      stats.badCoord++
      continue
    }
    parks.push({ name: String(r.PARK_NM).trim(), ...p })
  }
  return { items: parks, date: maxDate(rows.map((r) => excelDate(r.REFERENCE_DATE))), stats: { ...stats, used: parks.length } }
}

// ---------------------------------------------------------------------------
// 3. DB (supabase CLI 로 원격 SQL — 접속 정보는 출력하지 않는다)
// ---------------------------------------------------------------------------
const DB_URL = process.env.JIPGAK_DB_URL
function sql(args2, { write = false } = {}) {
  if (!DB_URL) throw new Error('JIPGAK_DB_URL 이 필요해요(docs/ops-location.md)')
  const res = spawnSync('supabase', ['db', 'query', `--remote=${DB_URL}`, '--agent', 'no', '-o', 'json', ...(write ? ['--yes'] : ['--read-only']), ...args2], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  if (res.status !== 0) throw new Error(`SQL 실패: ${(res.stderr || res.stdout).replaceAll(DB_URL, '<db-url>').slice(0, 2000)}`)
  return JSON.parse(res.stdout)
}

// ---------------------------------------------------------------------------
// 4. 계산
// ---------------------------------------------------------------------------
const round = (d) => (d === null || d === undefined ? null : Math.round(d))

function computeRow(c, data) {
  const from = { lat: c.lat, lng: c.lng }
  const row = { complex_id: c.id }
  if (data.station) {
    const { nearest, within1km } = stationMetrics(from, data.station.items)
    row.station_name = nearest ? nearest.station.name : null
    row.station_lines = nearest ? nearest.station.lines : null
    row.station_distance_m = nearest ? round(nearest.distance) : null
    row.stations_1km = within1km
  }
  if (data.school) {
    const e = nearestWithin(from, data.school.elementary)
    const m = nearestWithin(from, data.school.middle)
    row.elementary_name = e ? e.item.name : null
    row.elementary_distance_m = e ? round(e.distance) : null
    row.middle_name = m ? m.item.name : null
    row.middle_distance_m = m ? round(m.distance) : null
  }
  if (data.park) {
    const p = nearestWithin(from, data.park.items)
    row.park_name = p ? p.item.name : null
    row.park_distance_m = p ? round(p.distance) : null
  }
  return row
}

const pct = (n, d) => (d ? `${((n / d) * 100).toFixed(1)}%` : '-')
const median = (xs) => {
  const s = xs.filter((x) => x !== null).sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : null
}

async function main() {
  mkdirSync(CACHE, { recursive: true })
  const data = {}
  const dates = {}
  if (GROUPS.includes('station')) data.station = loadStations(await ensureFile('station'))
  if (GROUPS.includes('school')) data.school = loadSchools(await ensureFile('school'))
  if (GROUPS.includes('park')) data.park = loadParks(await ensureFile('park'))
  for (const g of GROUPS) {
    if (!data[g].date) throw new Error(`${g}: 원본 기준일을 읽지 못했어요`)
    dates[g] = data[g].date
    console.log(`· ${g}: 기준일 ${data[g].date}`, JSON.stringify(data[g].stats))
  }

  const complexes = sql(['select id, lat, lng from public.complexes order by id'])
  const withCoords = complexes.filter((c) => validPoint(c.lat, c.lng))
  console.log(`· 단지 ${complexes.length}곳, 좌표 있음 ${withCoords.length}곳, 좌표 없음(건너뜀) ${complexes.length - withCoords.length}곳`)

  const t0 = Date.now()
  const rows = withCoords.map((c) => computeRow({ id: c.id, lat: Number(c.lat), lng: Number(c.lng) }, data))
  const summary = { computed: rows.length, noCoords: complexes.length - withCoords.length, ms: Date.now() - t0, dates }
  if (data.station) {
    summary.stationNone = pct(rows.filter((r) => r.station_name === null).length, rows.length)
    summary.stationMedianM = median(rows.map((r) => r.station_distance_m))
    summary.stations1kmZero = pct(rows.filter((r) => r.stations_1km === 0).length, rows.length)
  }
  if (data.school) {
    summary.elementaryNone = pct(rows.filter((r) => r.elementary_name === null).length, rows.length)
    summary.middleNone = pct(rows.filter((r) => r.middle_name === null).length, rows.length)
    summary.elementaryMedianM = median(rows.map((r) => r.elementary_distance_m))
  }
  if (data.park) {
    summary.parkNone = pct(rows.filter((r) => r.park_name === null).length, rows.length)
    summary.parkMedianM = median(rows.map((r) => r.park_distance_m))
  }
  console.log('· 계산 요약', JSON.stringify(summary))
  writeFileSync(join(CACHE, 'last-run.json'), JSON.stringify({ at: new Date().toISOString(), groups: GROUPS, summary }, null, 2))

  if (DRY) {
    writeFileSync(join(CACHE, 'rows.json'), JSON.stringify(rows))
    console.log(`· --dry-run: 저장하지 않음. 결과는 ${join(CACHE, 'rows.json')}`)
    return
  }

  // 5. 저장(1,000행씩)
  let saved = 0
  const tag = `$loc${Date.now()}$`
  for (let i = 0; i < rows.length; i += CHUNK) {
    const part = rows.slice(i, i + CHUNK)
    const file = join(CACHE, 'save-chunk.sql')
    writeFileSync(
      file,
      `select public.save_location_metrics(${tag}${JSON.stringify(part)}${tag}::jsonb, array[${GROUPS.map((g) => `'${g}'`).join(',')}], ${tag}${JSON.stringify(dates)}${tag}::jsonb) as saved;`,
    )
    const out = sql(['-f', file], { write: true })
    saved += Number(out?.[0]?.saved ?? 0)
    rmSync(file)
    process.stdout.write(`\r· 저장 ${Math.min(i + CHUNK, rows.length)}/${rows.length}`)
  }
  console.log(`\n· 저장한 행 ${saved}`)
  const check = sql([
    "select count(*)::int as rows, pg_total_relation_size('public.complex_location_metrics')::bigint as bytes, max(computed_at) as last from public.complex_location_metrics",
  ])
  console.log('· 테이블', JSON.stringify(check[0]))
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})

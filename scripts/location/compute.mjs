#!/usr/bin/env node
// 입지 지표 계산(BANB-113 A1a · BANB-114 A1b): 공공데이터 파일 → 단지별 가장 가까운 역·초·중학교·공원·대형마트,
// 1km 안 역·학원·병원·의원 수 → complex_location_metrics.
// 사용법·출처·주기는 docs/ops-location.md. 원본 시설 목록은 DB에 넣지 않고, 받은 파일은 .cache/location/ 에만 둔다(커밋 안 함).
//
//   JIPGAK_DB_URL=postgresql://… node scripts/location/compute.mjs [--dry-run] [--refresh] [--groups station,school,park,store,mart]
//
// - 파일 다운로드는 공공데이터포털·철도산업정보센터·지방행정 인허가(file.localdata.go.kr) 파일 받기라 API 키·일일 한도와 무관하다(API 호출 0건).
// - 계산 규칙은 src/lib/location/geo.ts(앱과 같은 함수). 거리는 m 정수 반올림해 저장한다.
// - 저장은 save_location_metrics(p_groups 묶음 칸만 덮어씀) — 다시 돌려도 단지당 1행, 고르지 않은 묶음 칸은 지워지지 않는다.
// - 상가정보·대규모점포 규칙은 src/lib/location/store.ts, 대규모점포 좌표 변환(EPSG:5174 → WGS84)은 src/lib/location/tm.ts.
import { spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { readFirstSheet } from './xlsx.mjs'
import { countWithin, distanceM, groupStations, nearestWithin, stationMetrics, validPoint } from '../../src/lib/location/geo.ts'
import { applyMartAlias, dropStaleNearCurrent, isOpenMart, isStaleMart, martDisplayName, medianOf, roadAddressKey, storeDedupKey, storeKind } from '../../src/lib/location/store.ts'
import { epsg5174ToWgs84 } from '../../src/lib/location/tm.ts'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const DRY = flag('dry-run')
const REFRESH = flag('refresh')
const ALL_GROUPS = ['station', 'school', 'park', 'store', 'mart']
const GROUPS = opt('groups', ALL_GROUPS.join(',')).split(',').map((s) => s.trim()).filter(Boolean)
const CACHE = resolve(opt('cache', '.cache/location'))
const CHUNK = 1000
for (const g of GROUPS) if (!ALL_GROUPS.includes(g)) throw new Error(`--groups: ${g} 는 없는 묶음이에요(${ALL_GROUPS.join('·')})`)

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
  // 소상공인시장진흥공단 상가(상권)정보(15083033): 분기 ZIP(시도별 UTF-8 CSV 17개, 약 350MB → 풀면 1.5GB)
  store: { file: 'store', filePk: '15083033', custom: true },
  // 행정안전부 생활_대규모점포(포털 15045013 → 지방행정 인허가 파일 받기, CSV cp949, 좌표 EPSG:5174)
  mart: { file: 'marts.csv', custom: true },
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

/**
 * 공공데이터포털 파일데이터 받기(포털 화면의 [다운로드] 버튼과 같은 경로): 상세 화면에서 최신 파일 id → 파일 정보 → 한도 확인 → 받기.
 * 돌려주는 dataNm 끝 `_YYYYMMDD`가 원본 기준일이다(예: 소상공인시장진흥공단_상가(상권)정보_20260930).
 */
async function downloadPortalFile(pk, dest) {
  const page = (await getBuffer(`https://www.data.go.kr/data/${pk}/fileData.do`)).toString('utf8')
  const detail = new RegExp(`fn_fileDataDown\\('${pk}',\\s*'(uddi:[^']+)'`).exec(page)?.[1]
  if (!detail) throw new Error(`포털 ${pk}: 파일 id를 찾지 못했어요(화면 형식이 바뀌었는지 확인)`)
  const form = (o) => ({ method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) })
  const info = await (await fetch('https://www.data.go.kr/tcs/dss/selectFileDataDownload.do', form({ publicDataPk: pk, publicDataDetailPk: detail, publicDataTyCode: 'PR0051', fileDetailSn: '1' }))).json()
  if (!info.status || !info.atchFileId) throw new Error(`포털 ${pk}: 파일 정보를 받지 못했어요`)
  const limit = await (await fetch('https://www.data.go.kr/cmm/cmm/check-limit.json', form({ atchFileId: info.atchFileId, fileDetailSn: String(info.fileDetailSn) }))).json()
  if (limit.needCaptcha) throw new Error(`포털 ${pk}: 다운로드 한도(보안문자)에 걸렸어요. 잠시 뒤 다시 돌리세요`)
  writeFileSync(dest, await getBuffer(`https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=${info.atchFileId}&fileDetailSn=${info.fileDetailSn}`))
  const m = /_(\d{4})(\d{2})(\d{2})$/.exec(info.dataSetFileDetailInfo?.dataNm ?? '')
  return { dataNm: info.dataSetFileDetailInfo?.dataNm ?? null, date: m ? `${m[1]}-${m[2]}-${m[3]}` : null }
}

/** 지방행정 인허가 파일(file.localdata.go.kr). 브라우저 머리글이 없으면 403 이라 화면과 같은 머리글로 받는다 */
const LOCALDATA_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,text/csv,*/*',
  'Accept-Language': 'ko-KR,ko;q=0.9',
  Referer: 'https://file.localdata.go.kr/file/large_scale_retail_stores/info',
}
async function downloadLocaldata(slug, dest) {
  const base = 'https://file.localdata.go.kr'
  const check = await fetch(`${base}/file/validate/download-count`, { headers: LOCALDATA_HEADERS })
  if (check.status === 429) throw new Error('지방행정 인허가: 다운로드 횟수 제한(429). 잠시 뒤 다시 돌리세요')
  const res = await fetch(`${base}/file/download/${slug}/info`, { headers: LOCALDATA_HEADERS })
  if (!res.ok) throw new Error(`지방행정 인허가 다운로드 실패 ${res.status}: ${slug}`)
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()))
}

async function ensureFile(group) {
  const s = SOURCES[group]
  const path = join(CACHE, s.file)
  if (existsSync(path) && !REFRESH) return path
  console.log(`· ${group} 파일 받는 중…`)
  if (group === 'store') {
    const zip = join(CACHE, 'store.zip')
    const meta = await downloadPortalFile(s.filePk, zip)
    if (!meta.date) throw new Error(`상가정보: 파일 이름에서 기준일을 읽지 못했어요(${meta.dataNm})`)
    rmSync(path, { recursive: true, force: true })
    mkdirSync(path, { recursive: true })
    const un = spawnSync('unzip', ['-o', '-q', '-j', zip, '*.csv', '-d', path], { encoding: 'utf8' })
    if (un.status !== 0) throw new Error(`상가정보 압축 풀기 실패: ${un.stderr}`)
    writeFileSync(join(path, 'meta.json'), JSON.stringify(meta))
    rmSync(zip)
  } else if (group === 'mart') await downloadLocaldata('large_scale_retail_stores', path)
  else if (s.url) writeFileSync(path, await getBuffer(s.url))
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

/** CSV 한 줄 → 칸(따옴표·"" 이스케이프 처리). 따옴표가 닫히지 않으면 null(다음 줄과 이어 붙인다) */
function splitCsvLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else q = false
      } else cur += ch
    } else if (ch === '"') q = true
    else if (ch === ',') {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  if (q) return null
  out.push(cur)
  return out
}

/** CSV 줄 읽기(머리글 → 객체). 줄 안 줄바꿈은 이어 붙인다 */
async function* csvRows(lines) {
  let head = null
  let pending = ''
  for await (const raw of lines) {
    const line = pending ? `${pending}\n${raw}` : raw
    const cells = splitCsvLine(line)
    if (!cells) {
      pending = line
      continue
    }
    pending = ''
    if (!head) {
      head = cells.map((h) => h.replace(/^\uFEFF/, '').trim())
      continue
    }
    if (cells.length === 1 && cells[0] === '') continue
    yield { head, cells }
  }
}

const need = (head, names, what) => {
  const idx = Object.fromEntries(names.map((n) => [n, head.indexOf(n)]))
  const miss = names.filter((n) => idx[n] < 0)
  if (miss.length) throw new Error(`${what}: '${miss.join("', '")}' 칸이 없어요 (${head.join(', ')})`)
  return idx
}

const STORE_COLS = ['상호명', '상권업종대분류명', '상권업종중분류명', '상권업종소분류코드', '상권업종소분류명', '도로명주소', '경도', '위도']

/**
 * 상가정보 CSV(시도별) → 학원·병원·의원 좌표(중복 제거) + 마트 좌표 채우기용 도로명주소 좌표.
 * wantAddrs: 좌표 없는 마트의 도로명주소 키 — 같은 주소 업소들의 좌표를 모은다.
 */
async function loadStore(dir, wantAddrs) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.csv')).sort()
  if (files.length === 0) throw new Error(`상가정보: ${dir} 에 CSV 가 없어요(--refresh 로 다시 받기)`)
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  const stats = { files: files.length, rows: 0, academyRows: 0, hospitalRows: 0, badCoord: 0, duplicate: 0 }
  const seen = new Set()
  const academies = []
  const hospitals = []
  const subcats = {}
  const addrCoords = new Map()
  for (const f of files) {
    const lines = createInterface({ input: createReadStream(join(dir, f), { encoding: 'utf8' }), crlfDelay: Infinity })
    let idx = null
    for await (const { head, cells } of csvRows(lines)) {
      idx ??= need(head, STORE_COLS, `상가정보 ${f}`)
      stats.rows++
      const addrKey = wantAddrs.size ? roadAddressKey(cells[idx['도로명주소']] ?? '') : null
      const kind = storeKind(cells[idx['상권업종대분류명']] ?? '', cells[idx['상권업종중분류명']] ?? '', cells[idx['상권업종소분류코드']] ?? '')
      if (!kind && !(addrKey && wantAddrs.has(addrKey))) continue
      const p = validPoint(cells[idx['위도']], cells[idx['경도']])
      if (addrKey && wantAddrs.has(addrKey) && p) {
        if (!addrCoords.has(addrKey)) addrCoords.set(addrKey, { lats: [], lngs: [] })
        addrCoords.get(addrKey).lats.push(p.lat)
        addrCoords.get(addrKey).lngs.push(p.lng)
      }
      if (!kind) continue
      stats[kind === 'academy' ? 'academyRows' : 'hospitalRows']++
      const sub = `${cells[idx['상권업종소분류코드']]} ${cells[idx['상권업종소분류명']]}`
      subcats[sub] = (subcats[sub] ?? 0) + 1
      if (!p) {
        stats.badCoord++
        continue
      }
      const key = storeDedupKey(cells[idx['상호명']] ?? '', cells[idx['상권업종소분류코드']] ?? '', p.lat, p.lng)
      if (seen.has(key)) {
        stats.duplicate++
        continue
      }
      seen.add(key)
      ;(kind === 'academy' ? academies : hospitals).push(p)
    }
  }
  return { academies, hospitals, addrCoords, date: meta.date, stats: { ...stats, academies: academies.length, hospitals: hospitals.length, subcats } }
}

const MART_COLS = ['사업장명', '업태구분명', '영업상태명', '상세영업상태명', '점포구분명', '좌표정보(X)', '좌표정보(Y)', '도로명주소', '데이터갱신시점']

/** 대규모점포 CSV(cp949) → 영업 중 대형마트 목록(업태 대형마트 + 다른 업태의 대형마트 브랜드, 법인명은 상호 별칭). 좌표 없는 행은 도로명주소 키를 돌려주고, 나중에 상가정보 좌표로 채운다 */
async function loadMartsRaw(path) {
  const text = new TextDecoder('euc-kr').decode(readFileSync(path))
  const stats = { rows: 0, open: 0, otherType: 0, converted: 0, noCoord: 0, badCoord: 0 }
  const items = []
  const missing = []
  const dates = []
  let idx = null
  for await (const { head, cells } of csvRows(text.split(/\r?\n/))) {
    idx ??= need(head, MART_COLS, '대규모점포')
    stats.rows++
    const r = Object.fromEntries(MART_COLS.map((c) => [c, cells[idx[c]] ?? '']))
    dates.push(excelDate(r['데이터갱신시점']))
    if (!isOpenMart(r)) continue
    stats.open++
    const name = applyMartAlias(martDisplayName(r['사업장명']), roadAddressKey(r['도로명주소']))
    if (r['업태구분명'].trim() !== '대형마트') stats.otherType++
    const stale = isStaleMart(r)
    const x = r['좌표정보(X)'].trim()
    const y = r['좌표정보(Y)'].trim()
    if (x === '' || y === '') {
      stats.noCoord++
      missing.push({ name, stale, addrKey: roadAddressKey(r['도로명주소']) })
      continue
    }
    const w = epsg5174ToWgs84(Number(x), Number(y))
    const p = w && validPoint(w.lat, w.lng)
    if (!p) {
      stats.badCoord++
      continue
    }
    stats.converted++
    items.push({ name, stale, ...p })
  }
  return { items, missing, date: maxDate(dates), stats }
}

/** 좌표 없는 마트를 상가정보의 같은 도로명주소 업소 좌표(중앙값)로 채운다 */
function fillMarts(raw, addrCoords) {
  let filled = 0
  for (const m of raw.missing) {
    const c = m.addrKey ? addrCoords.get(m.addrKey) : null
    if (!c) continue
    const p = validPoint(medianOf(c.lats), medianOf(c.lngs))
    if (!p) continue
    raw.items.push({ name: m.name, stale: m.stale, ...p })
    filled++
  }
  const items = dropStaleNearCurrent(raw.items, distanceM)
  const stale = items.filter((m) => m.stale).map((m) => m.name)
  return {
    items,
    date: raw.date,
    stats: { ...raw.stats, filledByAddress: filled, skippedNoCoord: raw.missing.length - filled, staleDropped: raw.items.length - items.length, staleKept: stale, used: items.length },
  }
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
  if (data.store) {
    row.academies_1km = countWithin(from, data.store.academies)
    row.hospitals_1km = countWithin(from, data.store.hospitals)
  }
  if (data.mart) {
    const m = nearestWithin(from, data.mart.items)
    row.mart_name = m ? m.item.name : null
    row.mart_distance_m = m ? round(m.distance) : null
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
  // 마트 좌표 채우기에 상가정보가 필요해서 마트만 골라도 상가정보 파일을 읽는다(저장은 고른 묶음만)
  const martRaw = GROUPS.includes('mart') ? await loadMartsRaw(await ensureFile('mart')) : null
  if (GROUPS.includes('store') || martRaw) {
    const wantAddrs = new Set((martRaw?.missing ?? []).map((m) => m.addrKey).filter(Boolean))
    const store = await loadStore(await ensureFile('store'), wantAddrs)
    if (GROUPS.includes('store')) data.store = store
    if (martRaw) data.mart = fillMarts(martRaw, store.addrCoords)
  }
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
  if (data.store) {
    summary.academiesMedian = median(rows.map((r) => r.academies_1km))
    summary.academiesZero = pct(rows.filter((r) => r.academies_1km === 0).length, rows.length)
    summary.academiesMax = Math.max(...rows.map((r) => r.academies_1km))
    summary.hospitalsMedian = median(rows.map((r) => r.hospitals_1km))
    summary.hospitalsZero = pct(rows.filter((r) => r.hospitals_1km === 0).length, rows.length)
    summary.hospitalsMax = Math.max(...rows.map((r) => r.hospitals_1km))
  }
  if (data.mart) {
    summary.martNone = pct(rows.filter((r) => r.mart_name === null).length, rows.length)
    summary.martMedianM = median(rows.map((r) => r.mart_distance_m))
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

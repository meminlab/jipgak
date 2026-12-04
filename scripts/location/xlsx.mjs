// 아주 작은 XLSX 읽기(첫 시트 → 문자열·숫자 2차원 배열). 의존성 없이 zip(중앙 디렉터리) + inflateRaw 만 쓴다.
// 도시철도역사정보 파일 1개만 읽으려는 용도라 서식·날짜·수식은 다루지 않는다(날짜 칸은 엑셀 일련번호 숫자로 나온다).
import { inflateRawSync } from 'node:zlib'

function unzipEntries(buf) {
  // End of central directory: 시그니처 0x06054b50 를 뒤에서 찾는다
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('xlsx: zip 끝 레코드를 찾지 못했어요')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('xlsx: 중앙 디렉터리 형식 오류')
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    const lName = buf.readUInt16LE(local + 26)
    const lExtra = buf.readUInt16LE(local + 28)
    const start = local + 30 + lName + lExtra
    const raw = buf.subarray(start, start + csize)
    out.set(name, () => (method === 0 ? raw : inflateRawSync(raw)).toString('utf8'))
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

const unescape = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')

const colIndex = (ref) => {
  const letters = /^[A-Z]+/.exec(ref)[0]
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** 첫 시트를 행 배열로. 공유 문자열·인라인 문자열·숫자만 */
export function readFirstSheet(buf) {
  const entries = unzipEntries(buf)
  const shared = []
  const ss = entries.get('xl/sharedStrings.xml')
  if (ss) {
    for (const m of ss().matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(unescape([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')))
    }
  }
  const sheetName = [...entries.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0]
  if (!sheetName) throw new Error('xlsx: 시트가 없어요')
  const xml = entries.get(sheetName)()
  const rows = []
  for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = []
    for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1]
      const type = /t="(\w+)"/.exec(attrs)?.[1]
      const body = c[2] ?? ''
      let v = null
      if (type === 'inlineStr') v = unescape([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''))
      else {
        const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
        if (raw !== undefined) v = type === 's' ? shared[Number(raw)] : type === 'str' ? unescape(raw) : Number(raw)
      }
      row[ref ? colIndex(ref) : row.length] = v
    }
    rows.push(row)
  }
  return rows
}

/**
 * DB 사용량 표시(명세 7절, BANB-71). 순수 함수 — 화면과 분리.
 * 무료 한도 500MB. 350MB(70%)를 넘으면 경고(주황), 450MB(90%)를 넘으면 위험(빨강, 디자인 시안 기준).
 * MB = 1,000,000 바이트, 경계값은 "초과"로 판정(BANB-64 Q17, 기획 확정 2026-11-27).
 */
export const DB_LIMIT_MB = 500
export const DB_WARN_MB = 350
export const DB_DANGER_MB = 450
const MB = 1_000_000

export type DbUsageLevel = 'ok' | 'warn' | 'danger'

export interface DbUsageView {
  /** 표시용 정수 MB(반올림) */
  mb: number
  /** 막대 길이 0~100 */
  percent: number
  level: DbUsageLevel
  /** 경고 문구(ok 면 null) */
  message: string | null
  /** "마지막 기록 2026-12-01 06:10" (기기 시간대) */
  recordedLabel: string
}

export function dbUsageView(bytes: number, recordedAt: string): DbUsageView {
  const level: DbUsageLevel = bytes > DB_DANGER_MB * MB ? 'danger' : bytes > DB_WARN_MB * MB ? 'warn' : 'ok'
  const percent = Math.min(100, Math.max(0, (bytes / (DB_LIMIT_MB * MB)) * 100))
  const message =
    level === 'danger'
      ? `90%를 넘었어요. 곧 무료 한도(${DB_LIMIT_MB}MB)에 닿아요. Supabase 대시보드에서 용량을 확인해 주세요.`
      : level === 'warn'
        ? `70%를 넘었어요. 무료 한도(${DB_LIMIT_MB}MB)에 가까워지고 있어요. Supabase 대시보드에서 용량을 확인해 주세요.`
        : null
  return { mb: Math.round(bytes / MB), percent, level, message, recordedLabel: `마지막 기록 ${formatDateTime(recordedAt)}` }
}

function formatDateTime(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 단지의 스크랩 상태(☆ 채움 여부)를 읽는 훅 — BANB-70 */
import { useEffect, useState } from 'react'
import { fetchScrappedAreaIds } from '../lib/repo'

/**
 * 단지의 스크랩 상태(☆ 채움 여부). null = 아직 모름.
 * reloadKey 가 바뀌면 다시 읽는다 — 지도 시트를 열어 둔 채 목록에서 평형을 빼고 돌아온 경우(BANB-76).
 * 다시 읽는 동안에는 이전 값을 그대로 보여준다(☆ 깜빡임 방지).
 */
export default function useScrapState(
  areaIds: readonly number[] | null,
  reloadKey = 0,
): [number[] | null, (ids: number[]) => void] {
  const [scrapped, setScrapped] = useState<{ key: string; ids: number[] } | null>(null)
  const key = areaIds ? areaIds.join(',') : ''
  useEffect(() => {
    if (key === '') return
    let alive = true
    fetchScrappedAreaIds(key.split(',').map(Number))
      .then((ids) => alive && setScrapped({ key, ids }))
      .catch(() => alive && setScrapped({ key, ids: [] }))
    return () => {
      alive = false
    }
  }, [key, reloadKey])
  const current = scrapped && scrapped.key === key ? scrapped.ids : null
  return [current, (ids) => setScrapped({ key, ids })]
}


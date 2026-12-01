/** 단지의 스크랩 상태(☆ 채움 여부)를 읽는 훅 — BANB-70 */
import { useEffect, useState } from 'react'
import { fetchScrappedAreaIds } from '../lib/repo'

/** 단지의 스크랩 상태(☆ 채움 여부). null = 아직 모름 */
export default function useScrapState(areaIds: readonly number[] | null): [number[] | null, (ids: number[]) => void] {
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
  }, [key])
  const current = scrapped && scrapped.key === key ? scrapped.ids : null
  return [current, (ids) => setScrapped({ key, ids })]
}


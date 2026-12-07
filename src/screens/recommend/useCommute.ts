/**
 * 추천 카드 출퇴근 시간 조회 훅(BANB-134). 규칙은 lib/recommend/commute.ts(CommuteLookup), 서버 호출은 lib/repo 만 쓴다.
 * 결과는 앱을 연 동안만 이 모듈의 메모리에 둔다(새로고침하면 비워짐, localStorage·DB 저장 없음).
 */
import { useEffect, useState } from 'react'
import { CommuteLookup, type CommuteTarget, type Memory } from '../../lib/recommend/commute'
import { fetchCommuteTimes } from '../../lib/repo'

const memory: Memory = new Map()

export function useCommuteLookup(complexIds: readonly number[], targets: readonly CommuteTarget[]): CommuteLookup {
  const [lookup] = useState(() => new CommuteLookup(memory, fetchCommuteTimes))
  const [, setVersion] = useState(0)
  useEffect(() => {
    const off = lookup.subscribe(() => setVersion(lookup.version))
    return () => {
      off()
      lookup.dispose()
    }
  }, [lookup])
  const idsKey = complexIds.join(',')
  const targetsKey = targets.map((t) => t.key).join(',')
  useEffect(() => {
    lookup.setView(complexIds, targets)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 키가 같으면 같은 화면
  }, [lookup, idsKey, targetsKey])
  return lookup
}

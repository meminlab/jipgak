import { uniqueUmds, type UmdOption } from '../../lib/map/regions'
import { fetchRegionComplexes } from '../../lib/repo'

const umdCache = new Map<string, Promise<UmdOption[]>>()

/** 구의 동 목록(앱을 연 동안 캐시). 근무지 시트와 추천 카드 출퇴근 줄(동 이름)이 같이 쓴다 */
export function umdsOf(sigungu: string): Promise<UmdOption[]> {
  let p = umdCache.get(sigungu)
  if (!p) {
    p = fetchRegionComplexes(sigungu).then(uniqueUmds)
    p.catch(() => umdCache.delete(sigungu))
    umdCache.set(sigungu, p)
  }
  return p
}

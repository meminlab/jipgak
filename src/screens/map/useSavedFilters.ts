/**
 * 저장한 조건 목록 상태(BANB-84 S2). 지도 칩 [저장 N]과 시트가 같이 쓴다.
 * 쓰기 함수는 성공하면 목록을 바로 고치고, 실패하면 SavedFilterError 를 그대로 던진다(시트가 문구를 고른다).
 * 다른 기기에서 지운 항목(not_found)·상한·중복은 목록을 다시 읽어 맞춘다.
 */
import { useCallback, useEffect, useState } from 'react'
import type { MapFilter } from '../../lib/map/filter'
import { sortSaved, type SavedFilter } from '../../lib/map/savedFilters'
import {
  deleteSavedFilter,
  fetchSavedFilters,
  insertSavedFilter,
  overwriteSavedFilter,
  renameSavedFilter,
  SavedFilterError,
} from '../../lib/repo'

export type SavedList = { state: 'loading' } | { state: 'error' } | { state: 'ready'; items: SavedFilter[] }

export interface SavedFilters {
  list: SavedList
  /** silent = 지금 목록을 둔 채 다시 읽기(시트를 열 때). 실패해도 목록이 있으면 그대로 둔다 */
  reload: (silent?: boolean) => void
  insert: (name: string, filter: MapFilter) => Promise<void>
  overwrite: (id: number, filter: MapFilter) => Promise<void>
  rename: (id: number, name: string) => Promise<void>
  remove: (id: number) => Promise<void>
}

export default function useSavedFilters(userId: string): SavedFilters {
  const [list, setList] = useState<SavedList>({ state: 'loading' })
  const [seq, setSeq] = useState(0)
  const [silent, setSilent] = useState(false)

  useEffect(() => {
    let alive = true
    fetchSavedFilters()
      .then((items) => alive && setList({ state: 'ready', items: sortSaved(items) }))
      .catch(() => alive && setList((cur) => (silent && cur.state === 'ready' ? cur : { state: 'error' })))
    return () => {
      alive = false
    }
    // userId: 계정이 바뀌면 다시 읽는다
  }, [seq, silent, userId])

  const reload = useCallback((quiet = false) => {
    setSilent(quiet)
    if (!quiet) setList({ state: 'loading' })
    setSeq((n) => n + 1)
  }, [])

  const patch = (fn: (items: SavedFilter[]) => SavedFilter[]) =>
    setList((cur) => (cur.state === 'ready' ? { state: 'ready', items: sortSaved(fn(cur.items)) } : cur))

  /** 서버와 어긋난 실패면 목록을 맞춘 뒤 다시 던진다 */
  const sync = (e: unknown): never => {
    if (e instanceof SavedFilterError && e.kind !== 'other') reload(true)
    throw e
  }

  return {
    list,
    reload,
    insert: (name, filter) =>
      insertSavedFilter(name, filter).then((s) => patch((items) => [s, ...items]), sync),
    overwrite: (id, filter) =>
      overwriteSavedFilter(id, filter).then((s) => patch((items) => items.map((v) => (v.id === id ? s : v))), sync),
    rename: (id, name) =>
      renameSavedFilter(id, name).then((s) => patch((items) => items.map((v) => (v.id === id ? s : v))), sync),
    remove: (id) => deleteSavedFilter(id).then(() => patch((items) => items.filter((v) => v.id !== id))),
  }
}

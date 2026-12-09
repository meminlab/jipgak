/**
 * 테스트 전용: policy_rules 시드 마이그레이션의 JSON 을 그대로 읽어 Policy 를 만든다.
 * 단위 테스트가 실제로 DB 에 들어갈 값으로 QA 손계산을 검증하게 하려는 것이다.
 */
import seedSql from '../../../../supabase/migrations/20261127000000_policy_rules_seed.sql?raw'
import fundsSql from '../../../../supabase/migrations/20261208000000_user_funds.sql?raw'
import regulationSql from '../../../../supabase/migrations/20261210000000_regulation_lists.sql?raw'
import homeSql from '../../../../supabase/migrations/20261225000000_home_assets.sql?raw'
import { buildPolicy, type Policy, type PolicyRuleRow } from '../policy'

function rowsOf(sql: string, file: string): PolicyRuleRow[] {
  const m = /jsonb_to_recordset\(\$seed\$([\s\S]*?)\$seed\$::jsonb/.exec(sql)
  if (!m) throw new Error(`${file} 에서 $seed$ JSON 을 찾지 못했습니다`)
  return JSON.parse(m[1]) as PolicyRuleRow[]
}

export function seedRows(): PolicyRuleRow[] {
  return rowsOf(seedSql, '시드 마이그레이션')
}

/** BANB-90 마이그레이션이 추가하는 dsr.existing_loan 행 */
export function fundsRows(): PolicyRuleRow[] {
  return rowsOf(fundsSql, 'user_funds 마이그레이션')
}

/** QA 케이스 기준일(2026-11-19) 기준 Policy(BANB-64 회귀용: dsr.existing_loan 없음) */
export function seedPolicy(onDate = '2026-11-19'): Policy {
  return buildPolicy(seedRows(), onDate)
}

/** 내 자금 손계산(tc-my-funds-v1) 기준 Policy: 시드 + dsr.existing_loan, 기준일 2026-12-03 */
export function fundsPolicy(onDate = '2026-12-03', patch?: (rows: PolicyRuleRow[]) => PolicyRuleRow[]): Policy {
  const rows = [...seedRows(), ...fundsRows()]
  return buildPolicy(patch ? patch(rows) : rows, onDate)
}

/** BANB-105 마이그레이션이 바꾸는 region.regulated_sigungu(동탄 추가)와 새 region.land_permit_sigungu 행 */
export function regulationRows(): PolicyRuleRow[] {
  return rowsOf(regulationSql, 'regulation_lists 마이그레이션')
}

/**
 * 지금 운영 DB 와 같은 행: 시드 + dsr.existing_loan + BANB-105(같은 key·scope·시행일 행은 바꿈).
 * 마이그레이션의 update-or-insert 와 같은 규칙.
 */
export function currentRows(): PolicyRuleRow[] {
  const id = (r: PolicyRuleRow) => `${r.key}\u0000${r.region_scope}\u0000${r.effective_from}`
  const next = regulationRows()
  const replaced = new Set(next.map(id))
  return [...seedRows(), ...fundsRows()].filter((r) => !replaced.has(id(r))).concat(next)
}

export function currentPolicy(onDate = '2026-12-03'): Policy {
  return buildPolicy(currentRows(), onDate)
}

/** BANB-148 마이그레이션이 추가하는 tax.acquisition.second_house 행 */
export function homeRows(): PolicyRuleRow[] {
  return rowsOf(homeSql, 'home_assets 마이그레이션')
}

/** 보유 주택 손계산(tc-my-funds-v2 H) 기준 Policy: 지금 운영 행 + second_house, 기준일 2026-12-09 */
export function homePolicy(onDate = '2026-12-09'): Policy {
  return buildPolicy([...currentRows(), ...homeRows()], onDate)
}

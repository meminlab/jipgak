
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "api_daily_calls": {
                  Row: {
                    "api": string,"calls": number,"day": string,"quota_exhausted_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "api": string,"calls"?: number,"day": string,"quota_exhausted_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "api"?: string,"calls"?: number,"day"?: string,"quota_exhausted_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"area_groups": {
                  Row: {
                    "area_type_ids": (number)[],"complex_id": number,"computed_on": string,"display_supply_area": number | null,"early_peak_date": string | null,"early_peak_price": number | null,"exclusive_max": number,"exclusive_min": number,"id": number,"jeonse_count": number | null,"jeonse_gap": number | null,"jeonse_price": number | null,"jeonse_ratio": number | null,"latest_date": string | null,"latest_price": number | null,"max_price_6m": number | null,"min_price_6m": number | null,"peak_date": string | null,"peak_price": number | null,"rent_count": number | null,"rent_yield_tenths": number | null,"rep_area_type_id": number,"stats": (number)[] | null,"supply_max": number | null,"supply_min": number | null,"trade_count_7y": number,"type_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_ids": (number)[],"complex_id": number,"computed_on": string,"display_supply_area"?: number | null,"early_peak_date"?: string | null,"early_peak_price"?: number | null,"exclusive_max": number,"exclusive_min": number,"id": number,"jeonse_count"?: number | null,"jeonse_gap"?: number | null,"jeonse_price"?: number | null,"jeonse_ratio"?: number | null,"latest_date"?: string | null,"latest_price"?: number | null,"max_price_6m"?: number | null,"min_price_6m"?: number | null,"peak_date"?: string | null,"peak_price"?: number | null,"rent_count"?: number | null,"rent_yield_tenths"?: number | null,"rep_area_type_id": number,"stats"?: (number)[] | null,"supply_max"?: number | null,"supply_min"?: number | null,"trade_count_7y"?: number,"type_count": number
                  }
                  Update: {
                    "area_type_ids"?: (number)[],"complex_id"?: number,"computed_on"?: string,"display_supply_area"?: number | null,"early_peak_date"?: string | null,"early_peak_price"?: number | null,"exclusive_max"?: number,"exclusive_min"?: number,"id"?: number,"jeonse_count"?: number | null,"jeonse_gap"?: number | null,"jeonse_price"?: number | null,"jeonse_ratio"?: number | null,"latest_date"?: string | null,"latest_price"?: number | null,"max_price_6m"?: number | null,"min_price_6m"?: number | null,"peak_date"?: string | null,"peak_price"?: number | null,"rent_count"?: number | null,"rent_yield_tenths"?: number | null,"rep_area_type_id"?: number,"stats"?: (number)[] | null,"supply_max"?: number | null,"supply_min"?: number | null,"trade_count_7y"?: number,"type_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "area_groups_complex_id_fkey"
      columns: ["complex_id"]
isOneToOne: false
      referencedRelation: "complexes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "area_groups_rep_area_type_id_fkey"
      columns: ["rep_area_type_id"]
isOneToOne: false
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"area_market_metrics": {
                  Row: {
                    "area_type_id": number,"complex_turnover": number | null,"computed_at": string,"current_price": number | null,"defense_ratio": number | null,"peak_price": number | null,"valid_trades_12m": number
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"complex_turnover"?: number | null,"computed_at"?: string,"current_price"?: number | null,"defense_ratio"?: number | null,"peak_price"?: number | null,"valid_trades_12m"?: number
                  }
                  Update: {
                    "area_type_id"?: number,"complex_turnover"?: number | null,"computed_at"?: string,"current_price"?: number | null,"defense_ratio"?: number | null,"peak_price"?: number | null,"valid_trades_12m"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "area_market_metrics_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: true
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"area_type_halves": {
                  Row: {
                    "area_type_id": number,"stats": (number)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"stats": (number)[]
                  }
                  Update: {
                    "area_type_id"?: number,"stats"?: (number)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "area_type_halves_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: true
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"area_types": {
                  Row: {
                    "complex_id": number,"early_peak_date": string | null,"early_peak_price": number | null,"exclusive_area": number,"id": number,"jeonse_count": number | null,"jeonse_gap": number | null,"jeonse_price": number | null,"jeonse_ratio": number | null,"latest_date": string | null,"latest_price": number | null,"max_price_6m": number | null,"min_price_6m": number | null,"peak_date": string | null,"peak_price": number | null,"rent_count": number | null,"rent_stats_on": string | null,"rent_yield_tenths": number | null,"summary_updated_at": string | null,"supply_area": number | null,"supply_area_checked_at": string | null,"supply_area_source": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "complex_id": number,"early_peak_date"?: string | null,"early_peak_price"?: number | null,"exclusive_area": number,"id"?: never,"jeonse_count"?: number | null,"jeonse_gap"?: number | null,"jeonse_price"?: number | null,"jeonse_ratio"?: number | null,"latest_date"?: string | null,"latest_price"?: number | null,"max_price_6m"?: number | null,"min_price_6m"?: number | null,"peak_date"?: string | null,"peak_price"?: number | null,"rent_count"?: number | null,"rent_stats_on"?: string | null,"rent_yield_tenths"?: number | null,"summary_updated_at"?: string | null,"supply_area"?: number | null,"supply_area_checked_at"?: string | null,"supply_area_source"?: string | null
                  }
                  Update: {
                    "complex_id"?: number,"early_peak_date"?: string | null,"early_peak_price"?: number | null,"exclusive_area"?: number,"id"?: never,"jeonse_count"?: number | null,"jeonse_gap"?: number | null,"jeonse_price"?: number | null,"jeonse_ratio"?: number | null,"latest_date"?: string | null,"latest_price"?: number | null,"max_price_6m"?: number | null,"min_price_6m"?: number | null,"peak_date"?: string | null,"peak_price"?: number | null,"rent_count"?: number | null,"rent_stats_on"?: string | null,"rent_yield_tenths"?: number | null,"summary_updated_at"?: string | null,"supply_area"?: number | null,"supply_area_checked_at"?: string | null,"supply_area_source"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "area_types_complex_id_fkey"
      columns: ["complex_id"]
isOneToOne: false
      referencedRelation: "complexes"
      referencedColumns: ["id"]
    }
                  ]
                },"complex_location_metrics": {
                  Row: {
                    "academies_1km": number | null,"complex_id": number,"computed_at": string,"elementary_distance_m": number | null,"elementary_name": string | null,"hospitals_1km": number | null,"mart_distance_m": number | null,"mart_name": string | null,"middle_distance_m": number | null,"middle_name": string | null,"park_distance_m": number | null,"park_name": string | null,"source_dates": NonNullable<Json>,"station_distance_m": number | null,"station_lines": (string)[] | null,"station_name": string | null,"stations_1km": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "academies_1km"?: number | null,"complex_id": number,"computed_at"?: string,"elementary_distance_m"?: number | null,"elementary_name"?: string | null,"hospitals_1km"?: number | null,"mart_distance_m"?: number | null,"mart_name"?: string | null,"middle_distance_m"?: number | null,"middle_name"?: string | null,"park_distance_m"?: number | null,"park_name"?: string | null,"source_dates"?: NonNullable<Json>,"station_distance_m"?: number | null,"station_lines"?: (string)[] | null,"station_name"?: string | null,"stations_1km"?: number | null
                  }
                  Update: {
                    "academies_1km"?: number | null,"complex_id"?: number,"computed_at"?: string,"elementary_distance_m"?: number | null,"elementary_name"?: string | null,"hospitals_1km"?: number | null,"mart_distance_m"?: number | null,"mart_name"?: string | null,"middle_distance_m"?: number | null,"middle_name"?: string | null,"park_distance_m"?: number | null,"park_name"?: string | null,"source_dates"?: NonNullable<Json>,"station_distance_m"?: number | null,"station_lines"?: (string)[] | null,"station_name"?: string | null,"stations_1km"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "complex_location_metrics_complex_id_fkey"
      columns: ["complex_id"]
isOneToOne: true
      referencedRelation: "complexes"
      referencedColumns: ["id"]
    }
                  ]
                },"complexes": {
                  Row: {
                    "approved_on": string | null,"apt_seq": string | null,"bonbun": number | null,"bubun": number | null,"build_year": number | null,"builder": string | null,"building_coverage_ratio": number | null,"building_coverage_ratio_source": string | null,"buildings": number | null,"created_at": string,"floor_area_ratio": number | null,"floor_area_ratio_source": string | null,"geocoded_at": string | null,"hallway_type": string | null,"heating_type": string | null,"households": number | null,"id": number,"jibun": string | null,"kapt_code": string | null,"kapt_synced_at": string | null,"lat": number | null,"ledger_counts_checked_at": string | null,"ledger_households": number | null,"ledger_households_source": string | null,"ledger_parking_source": string | null,"ledger_parking_spaces": number | null,"lng": number | null,"match_status": string,"name": string,"name_key": string | null,"name_variants": (string)[] | null,"parking_spaces": number | null,"ratio_checked_at": string | null,"ratio_error_count": number,"ratio_error_on": string | null,"sigungu_code": string,"umd_code": string | null,"umd_name": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_on"?: string | null,"apt_seq"?: string | null,"bonbun"?: number | null,"bubun"?: number | null,"build_year"?: number | null,"builder"?: string | null,"building_coverage_ratio"?: number | null,"building_coverage_ratio_source"?: string | null,"buildings"?: number | null,"created_at"?: string,"floor_area_ratio"?: number | null,"floor_area_ratio_source"?: string | null,"geocoded_at"?: string | null,"hallway_type"?: string | null,"heating_type"?: string | null,"households"?: number | null,"id"?: never,"jibun"?: string | null,"kapt_code"?: string | null,"kapt_synced_at"?: string | null,"lat"?: number | null,"ledger_counts_checked_at"?: string | null,"ledger_households"?: number | null,"ledger_households_source"?: string | null,"ledger_parking_source"?: string | null,"ledger_parking_spaces"?: number | null,"lng"?: number | null,"match_status"?: string,"name": string,"name_key"?: string | null,"name_variants"?: (string)[] | null,"parking_spaces"?: number | null,"ratio_checked_at"?: string | null,"ratio_error_count"?: number,"ratio_error_on"?: string | null,"sigungu_code": string,"umd_code"?: string | null,"umd_name"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "approved_on"?: string | null,"apt_seq"?: string | null,"bonbun"?: number | null,"bubun"?: number | null,"build_year"?: number | null,"builder"?: string | null,"building_coverage_ratio"?: number | null,"building_coverage_ratio_source"?: string | null,"buildings"?: number | null,"created_at"?: string,"floor_area_ratio"?: number | null,"floor_area_ratio_source"?: string | null,"geocoded_at"?: string | null,"hallway_type"?: string | null,"heating_type"?: string | null,"households"?: number | null,"id"?: never,"jibun"?: string | null,"kapt_code"?: string | null,"kapt_synced_at"?: string | null,"lat"?: number | null,"ledger_counts_checked_at"?: string | null,"ledger_households"?: number | null,"ledger_households_source"?: string | null,"ledger_parking_source"?: string | null,"ledger_parking_spaces"?: number | null,"lng"?: number | null,"match_status"?: string,"name"?: string,"name_key"?: string | null,"name_variants"?: (string)[] | null,"parking_spaces"?: number | null,"ratio_checked_at"?: string | null,"ratio_error_count"?: number,"ratio_error_on"?: string | null,"sigungu_code"?: string,"umd_code"?: string | null,"umd_name"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "complexes_sigungu_code_fkey"
      columns: ["sigungu_code"]
isOneToOne: false
      referencedRelation: "sigungu_codes"
      referencedColumns: ["code"]
    }
                  ]
                },"kapt_complexes": {
                  Row: {
                    "addr": string | null,"approved_on": string | null,"bonbun": number | null,"bubun": number | null,"builder": string | null,"buildings": number | null,"hallway_type": string | null,"heating_type": string | null,"households": number | null,"info_synced_at": string | null,"is_san": boolean | null,"kapt_code": string,"listed_at": string,"name": string,"name_key": string | null,"name_variants": (string)[] | null,"parking_spaces": number | null,"road_addr": string | null,"sigungu_code": string,"umd_code": string | null,"umd_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "addr"?: string | null,"approved_on"?: string | null,"bonbun"?: number | null,"bubun"?: number | null,"builder"?: string | null,"buildings"?: number | null,"hallway_type"?: string | null,"heating_type"?: string | null,"households"?: number | null,"info_synced_at"?: string | null,"is_san"?: boolean | null,"kapt_code": string,"listed_at"?: string,"name": string,"name_key"?: string | null,"name_variants"?: (string)[] | null,"parking_spaces"?: number | null,"road_addr"?: string | null,"sigungu_code": string,"umd_code"?: string | null,"umd_name"?: string | null
                  }
                  Update: {
                    "addr"?: string | null,"approved_on"?: string | null,"bonbun"?: number | null,"bubun"?: number | null,"builder"?: string | null,"buildings"?: number | null,"hallway_type"?: string | null,"heating_type"?: string | null,"households"?: number | null,"info_synced_at"?: string | null,"is_san"?: boolean | null,"kapt_code"?: string,"listed_at"?: string,"name"?: string,"name_key"?: string | null,"name_variants"?: (string)[] | null,"parking_spaces"?: number | null,"road_addr"?: string | null,"sigungu_code"?: string,"umd_code"?: string | null,"umd_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "kapt_complexes_sigungu_code_fkey"
      columns: ["sigungu_code"]
isOneToOne: false
      referencedRelation: "sigungu_codes"
      referencedColumns: ["code"]
    }
                  ]
                },"ops_metrics": {
                  Row: {
                    "db_size_bytes": number | null,"detail": Json | null,"error_count": number,"fetched_count": number | null,"id": number,"job": string,"recorded_at": string,"upserted_count": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "db_size_bytes"?: number | null,"detail"?: Json | null,"error_count"?: number,"fetched_count"?: number | null,"id"?: never,"job": string,"recorded_at"?: string,"upserted_count"?: number | null
                  }
                  Update: {
                    "db_size_bytes"?: number | null,"detail"?: Json | null,"error_count"?: number,"fetched_count"?: number | null,"id"?: never,"job"?: string,"recorded_at"?: string,"upserted_count"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"policy_rules": {
                  Row: {
                    "checked_on": string | null,"effective_from": string,"effective_to": string | null,"id": number,"key": string,"note": string | null,"region_scope": string,"source_url": string | null,"value": NonNullable<Json>,"verified": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "checked_on"?: string | null,"effective_from": string,"effective_to"?: string | null,"id"?: never,"key": string,"note"?: string | null,"region_scope"?: string,"source_url"?: string | null,"value": NonNullable<Json>,"verified"?: boolean
                  }
                  Update: {
                    "checked_on"?: string | null,"effective_from"?: string,"effective_to"?: string | null,"id"?: never,"key"?: string,"note"?: string | null,"region_scope"?: string,"source_url"?: string | null,"value"?: NonNullable<Json>,"verified"?: boolean
                  }
                  Relationships: [
                    
                  ]
                },"rent_trades": {
                  Row: {
                    "area_type_id": number,"contract_date": string,"contract_kind": number,"deposit": number,"monthly_rent": number,"trade_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"contract_date": string,"contract_kind": number,"deposit": number,"monthly_rent": number,"trade_count"?: number
                  }
                  Update: {
                    "area_type_id"?: number,"contract_date"?: string,"contract_kind"?: number,"deposit"?: number,"monthly_rent"?: number,"trade_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "rent_trades_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: false
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"sigungu_code_changes": {
                  Row: {
                    "effective_on": string,"new_code": string,"old_code": string
                  }
                  ComputedFields: never
                  Insert: {
                    "effective_on": string,"new_code": string,"old_code": string
                  }
                  Update: {
                    "effective_on"?: string,"new_code"?: string,"old_code"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sigungu_code_changes_new_code_fkey"
      columns: ["new_code"]
isOneToOne: false
      referencedRelation: "sigungu_codes"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "sigungu_code_changes_old_code_fkey"
      columns: ["old_code"]
isOneToOne: false
      referencedRelation: "sigungu_codes"
      referencedColumns: ["code"]
    }
                  ]
                },"sigungu_codes": {
                  Row: {
                    "code": string,"is_active": boolean,"is_capital_area": boolean,"is_collected": boolean,"sido_name": string,"sigungu_name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"is_active"?: boolean,"is_capital_area"?: boolean,"is_collected"?: boolean,"sido_name": string,"sigungu_name": string
                  }
                  Update: {
                    "code"?: string,"is_active"?: boolean,"is_capital_area"?: boolean,"is_collected"?: boolean,"sido_name"?: string,"sigungu_name"?: string
                  }
                  Relationships: [
                    
                  ]
                },"trades_archive": {
                  Row: {
                    "area_type_id": number,"trades": (number)[],"year": number
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"trades": (number)[],"year": number
                  }
                  Update: {
                    "area_type_id"?: number,"trades"?: (number)[],"year"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "trades_archive_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: false
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"trades_history_staging": {
                  Row: {
                    "area_type_id": number,"contract_date": string,"dong": string | null,"floor": number | null,"is_cancelled": boolean,"price": number
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"contract_date": string,"dong"?: string | null,"floor"?: number | null,"is_cancelled": boolean,"price": number
                  }
                  Update: {
                    "area_type_id"?: number,"contract_date"?: string,"dong"?: string | null,"floor"?: number | null,"is_cancelled"?: boolean,"price"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "trades_history_staging_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: false
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"trades_recent": {
                  Row: {
                    "area_type_id": number,"cancelled_on": string | null,"contract_date": string,"dong": string | null,"floor": number | null,"is_direct": boolean,"price": number,"registered_on": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"cancelled_on"?: string | null,"contract_date": string,"dong"?: string | null,"floor"?: number | null,"is_direct"?: boolean,"price": number,"registered_on"?: string | null
                  }
                  Update: {
                    "area_type_id"?: number,"cancelled_on"?: string | null,"contract_date"?: string,"dong"?: string | null,"floor"?: number | null,"is_direct"?: boolean,"price"?: number,"registered_on"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "trades_recent_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: false
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"user_area_notes": {
                  Row: {
                    "area_type_id": number,"bathrooms": number | null,"memo": string | null,"rooms": number | null,"supply_area": number | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"bathrooms"?: number | null,"memo"?: string | null,"rooms"?: number | null,"supply_area"?: number | null,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "area_type_id"?: number,"bathrooms"?: number | null,"memo"?: string | null,"rooms"?: number | null,"supply_area"?: number | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_area_notes_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: false
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"user_assets": {
                  Row: {
                    "amount": number,"created_at": string,"home_plan": string | null,"id": number,"kind": string,"sale_before_closing": boolean,"sell_extra_cost": number,"updated_at": string,"use_for_purchase": boolean,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"home_plan"?: string | null,"id"?: never,"kind": string,"sale_before_closing"?: boolean,"sell_extra_cost"?: number,"updated_at"?: string,"use_for_purchase"?: boolean,"user_id"?: string
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"home_plan"?: string | null,"id"?: never,"kind"?: string,"sale_before_closing"?: boolean,"sell_extra_cost"?: number,"updated_at"?: string,"use_for_purchase"?: boolean,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_complexes": {
                  Row: {
                    "area_type_id": number,"created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "area_type_id": number,"created_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "area_type_id"?: number,"created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_complexes_area_type_id_fkey"
      columns: ["area_type_id"]
isOneToOne: false
      referencedRelation: "area_types"
      referencedColumns: ["id"]
    }
                  ]
                },"user_loans": {
                  Row: {
                    "asset_id": number | null,"balance": number,"created_at": string,"credit_limit": number | null,"id": number,"interest_rate": number,"jeonse_regulated": boolean,"kind": string,"monthly_payment_won": number | null,"remaining_months": number,"repay_before_purchase": boolean,"repayment": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "asset_id"?: number | null,"balance": number,"created_at"?: string,"credit_limit"?: number | null,"id"?: never,"interest_rate": number,"jeonse_regulated"?: boolean,"kind": string,"monthly_payment_won"?: number | null,"remaining_months": number,"repay_before_purchase"?: boolean,"repayment": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "asset_id"?: number | null,"balance"?: number,"created_at"?: string,"credit_limit"?: number | null,"id"?: never,"interest_rate"?: number,"jeonse_regulated"?: boolean,"kind"?: string,"monthly_payment_won"?: number | null,"remaining_months"?: number,"repay_before_purchase"?: boolean,"repayment"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_preferences": {
                  Row: {
                    "commuters": NonNullable<Json>,"excluded_complex_ids": (number)[],"filters": NonNullable<Json>,"preferences": NonNullable<Json>,"updated_at": string,"user_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "commuters"?: NonNullable<Json>,"excluded_complex_ids"?: (number)[],"filters"?: NonNullable<Json>,"preferences"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string,"version"?: number
                  }
                  Update: {
                    "commuters"?: NonNullable<Json>,"excluded_complex_ids"?: (number)[],"filters"?: NonNullable<Json>,"preferences"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string,"version"?: number
                  }
                  Relationships: [
                    
                  ]
                },"user_profile": {
                  Row: {
                    "annual_income": number | null,"created_at": string,"existing_annual_debt": number,"house_count": number,"include_moving_cost": boolean,"interest_rate": number | null,"is_first_time_buyer": boolean,"lender_type": string,"loan_term_years": number,"moving_cost": number,"repayment_type": string,"seed_money": number | null,"spouse_income": number | null,"include_spouse_income": boolean,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "annual_income"?: number | null,"created_at"?: string,"existing_annual_debt"?: number,"house_count"?: number,"include_moving_cost"?: boolean,"interest_rate"?: number | null,"is_first_time_buyer"?: boolean,"lender_type"?: string,"loan_term_years"?: number,"moving_cost"?: number,"repayment_type"?: string,"seed_money"?: number | null,"spouse_income"?: number | null,"include_spouse_income"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "annual_income"?: number | null,"created_at"?: string,"existing_annual_debt"?: number,"house_count"?: number,"include_moving_cost"?: boolean,"interest_rate"?: number | null,"is_first_time_buyer"?: boolean,"lender_type"?: string,"loan_term_years"?: number,"moving_cost"?: number,"repayment_type"?: string,"seed_money"?: number | null,"spouse_income"?: number | null,"include_spouse_income"?: boolean,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_saved_filters": {
                  Row: {
                    "created_at": string,"filter": NonNullable<Json>,"id": number,"name": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"filter": NonNullable<Json>,"id"?: never,"name": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"filter"?: NonNullable<Json>,"id"?: never,"name"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "trades_7y": {
                  Row: {
                    "area_type_id": number | null,"cancelled_on": string | null,"contract_date": string | null,"dong": string | null,"floor": number | null,"is_archived": boolean | null,"is_cancelled": boolean | null,"is_direct": boolean | null,"price": number | null,"registered_on": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "archive_trades":
{ Args: { "p_today"?: string }; Returns: Json
                           },
"area_group_half_series":
{ Args: { "p_area_type_id": number,"p_today"?: string }; Returns: {
              "half": number,"in_progress": boolean,"max_date": string,"max_price": number,"median_price": number,"min_price": number,"period_start": string,"trade_count": number,"year": number
            }[]
                           },
"area_group_members":
{ Args: { "p_complex_ids": (number)[] }; Returns: {
              "area_type_id": number,"complex_id": number,"group_id": number
            }[]
                           },
"area_type_half_series":
{ Args: { "p_area_type_id": number,"p_today"?: string }; Returns: {
              "half": number,"in_progress": boolean,"max_date": string,"max_price": number,"median_price": number,"min_price": number,"period_start": string,"trade_count": number,"year": number
            }[]
                           },
"area_type_valid_trades":
{ Args: { "p_area_type_id": number,"p_from": string }; Returns: {
              "contract_date": string,"price": number
            }[]
                           },
"calc_rent_stats":
{ Args: { "p_jeonse_deposits": (number)[],"p_sale_prices": (number)[],"p_wolse_deposits": (number)[],"p_wolse_rents": (number)[] }; Returns: {
              "jeonse_count": number,"jeonse_gap": number,"jeonse_price": number,"jeonse_ratio": number,"rent_count": number,"rent_yield_tenths": number,"sale_median": number
            }[]
                           },
"claim_api_call":
{ Args: { "p_api": string,"p_cap": number,"p_day": string }; Returns: Json
                           },
"claim_supply_area_target":
{ Args: { "p_complex_id": number }; Returns: Json
                           },
"complex_ids_of_area_types":
{ Args: { "p_area_type_ids": (number)[] }; Returns: (number)[]
                           },
"complex_name_variants":
{ Args: { "p_name": string,"p_umd_name": string }; Returns: (string)[]
                           },
"complexes_to_geocode":
{ Args: { "p_limit"?: number }; Returns: {
              "bonbun": number,"id": number,"jibun": string,"kapt_addr": string,"road_addr": string,"sido_name": string,"sigungu_code": string,"sigungu_name": string,"umd_name": string
            }[]
                           },
"finalize_completed_history_halves":
{ Args: { "p_max_halves"?: number,"p_today"?: string }; Returns: Json
                           },
"finalize_history_half":
{ Args: { "p_half": number,"p_today"?: string }; Returns: Json
                           },
"half_of":
{ Args: { "p_date": string }; Returns: number
                           },
"half_start":
{ Args: { "p_half": number }; Returns: string
                           },
"ingest_history_trades":
{ Args: { "p_rows": Json }; Returns: Json
                           },
"ingest_rent_trades":
{ Args: { "p_rows": Json,"p_sigungu_code": string,"p_today"?: string,"p_ym": string }; Returns: Json
                           },
"ingest_trades":
{ Args: { "p_rows": Json,"p_sigungu_code": string,"p_today"?: string }; Returns: Json
                           },
"log_ops_metric":
{ Args: { "p_detail"?: Json,"p_error_count"?: number,"p_fetched_count"?: number,"p_job": string,"p_upserted_count"?: number }; Returns: number
                           },
"mark_api_quota_exhausted":
{ Args: { "p_api": string,"p_day": string }; Returns: undefined
                           },
"match_complexes":
{ Args: { "p_force"?: boolean,"p_max_changes"?: number }; Returns: Json
                           },
"median_floor":
{ Args: { "p_values": (number)[] }; Returns: number
                           },
"normalize_complex_name":
{ Args: { "p_drop_bracketed"?: boolean,"p_name": string }; Returns: string
                           },
"pack_archived_trade":
{ Args: { "p_contract_date": string,"p_floor": number,"p_is_cancelled": boolean,"p_is_direct": boolean,"p_price": number }; Returns: number
                           },
"pack_half_stats":
{ Args: { "p_count": number,"p_half": number,"p_max_date": string,"p_max_price": number,"p_median_price": number,"p_min_price": number }; Returns: (number)[]
                           },
"ratio_targets":
{ Args: { "p_limit": number,"p_today": string }; Returns: Json
                           },
"raw_half_from":
{ Args: { "p_today": string }; Returns: number
                           },
"rebuild_area_groups":
{ Args: { "p_after"?: number,"p_limit"?: number,"p_today"?: string }; Returns: Json
                           },
"rebuild_area_type_halves":
{ Args: { "p_today"?: string }; Returns: Json
                           },
"recommend_commuters_ok":
{ Args: { "p": Json }; Returns: boolean
                           },
"recommend_complexes":
{ Args: { "p_buckets"?: (string)[],"p_budget"?: Json,"p_commuters"?: Json,"p_excluded"?: (number)[],"p_min_households"?: number,"p_prefs"?: (string)[],"p_price_max"?: number,"p_price_min"?: number,"p_regions"?: (string)[] }; Returns: Json
                           },
"recommend_filters_ok":
{ Args: { "p": Json }; Returns: boolean
                           },
"recommend_outlier_ok":
{ Args: { "p_median": number,"p_pct": number,"p_price": number }; Returns: boolean
                           },
"recommend_price_ok":
{ Args: { "v": number }; Returns: boolean
                           },
"recommend_preferences_ok":
{ Args: { "p": Json }; Returns: boolean
                           },
"recommend_scoring":
{ Args: { "p_today": string }; Returns: Json
                           },
"recommend_work_ok":
{ Args: { "w": Json }; Returns: boolean
                           },
"record_ratio_errors":
{ Args: { "p_ids": (number)[],"p_today": string }; Returns: number
                           },
"refresh_6m_window":
{ Args: { "p_today"?: string }; Returns: number
                           },
"refresh_area_group_rent":
{ Args: { "p_complex_ids": (number)[],"p_today"?: string }; Returns: number
                           },
"refresh_area_groups":
{ Args: { "p_complex_ids": (number)[],"p_today"?: string }; Returns: number
                           },
"refresh_area_market_metrics":
{ Args: { "p_today"?: string }; Returns: Json
                           },
"refresh_area_type_halves":
{ Args: { "p_area_type_ids": (number)[],"p_today"?: string }; Returns: number
                           },
"refresh_area_type_peaks":
{ Args: { "p_area_type_ids": (number)[] }; Returns: number
                           },
"refresh_area_type_rent_stats":
{ Args: { "p_area_type_ids": (number)[],"p_today"?: string }; Returns: number
                           },
"refresh_area_type_summary":
{ Args: { "p_area_type_ids": (number)[],"p_today"?: string }; Returns: number
                           },
"refresh_rent_window":
{ Args: { "p_today"?: string }; Returns: Json
                           },
"rent_keep_from":
{ Args: { "p_today": string }; Returns: string
                           },
"rent_yield_median":
{ Args: { "p_deposits": (number)[],"p_rents": (number)[],"p_sale_median": number }; Returns: {
              "used_count": number,"yield_tenths": number
            }[]
                           },
"save_geocodes":
{ Args: { "p_rows": Json }; Returns: number
                           },
"save_kapt_heating":
{ Args: { "p_rows": Json }; Returns: number
                           },
"save_location_metrics":
{ Args: { "p_dates": Json,"p_groups": (string)[],"p_rows": Json }; Returns: number
                           },
"save_ratios":
{ Args: { "p_rows": Json }; Returns: number
                           },
"save_supply_areas":
{ Args: { "p_complex_id": number,"p_results": Json }; Returns: number
                           },
"strip_dong_prefix":
{ Args: { "p_name": string,"p_umd_name": string }; Returns: string
                           },
"unpack_half_stats":
{ Args: { "p_stats": (number)[] }; Returns: {
              "half_no": number,"max_date": string,"max_price": number,"median_price": number,"min_price": number,"trade_count": number
            }[]
                           },
"upsert_kapt_info":
{ Args: { "p_rows": Json }; Returns: number
                           },
"upsert_kapt_list":
{ Args: { "p_rows": Json,"p_sigungu_code": string }; Returns: number
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const

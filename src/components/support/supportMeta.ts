// Single source for labels, colours, badge variants and icons of the support cockpit
// (pattern of components/tickets/ticketMeta.ts). Lane colours must look the same everywhere:
// board column, badge, lane strip, handover and mail.
import {
  Bug, Eye, FileText, MessageSquare, Siren, Sparkles, Wrench, CircleDot, type LucideIcon,
} from 'lucide-react'
import type { BadgeVariant } from '@/components/ui/Badge'
import type { StatTone } from '@/components/ui/StatCard'
import type { SupportCaseType, SupportFlag, SupportLane, SupportTeamSettings } from '@/types'

export const LANE_ORDER: SupportLane[] = ['new', 'us', 'waiting_external', 'in_development', 'waiting_release', 'ready_to_return', 'done']
/** Lanes shown in the overview strip (done is only on the board) */
export const OPEN_LANES: SupportLane[] = LANE_ORDER.filter((l) => l !== 'done')

export interface LaneMeta {
  labelKey: string
  /** Tailwind class for the 8-px dot */
  dotCls: string
  badge: BadgeVariant
  tone: StatTone
  order: number
}

export const LANE_META: Record<SupportLane, LaneMeta> = {
  new:              { labelKey: 'support.lane.new',              dotCls: 'bg-indigo-500',                    badge: 'indigo',  tone: 'indigo',  order: 0 },
  us:               { labelKey: 'support.lane.us',               dotCls: 'bg-amber-500',                     badge: 'warning', tone: 'amber',   order: 1 },
  waiting_external: { labelKey: 'support.lane.waiting_external', dotCls: 'bg-sky-500',                       badge: 'info',    tone: 'sky',     order: 2 },
  in_development:   { labelKey: 'support.lane.in_development',   dotCls: 'bg-violet-500',                    badge: 'purple',  tone: 'violet',  order: 3 },
  waiting_release:  { labelKey: 'support.lane.waiting_release',  dotCls: 'bg-slate-400',                     badge: 'default', tone: 'slate',   order: 4 },
  ready_to_return:  { labelKey: 'support.lane.ready_to_return',  dotCls: 'bg-emerald-500',                   badge: 'success', tone: 'emerald', order: 5 },
  done:             { labelKey: 'support.lane.done',             dotCls: 'bg-slate-300 dark:bg-slate-600',   badge: 'outline', tone: 'slate',   order: 6 },
}

export interface TypeMeta { labelKey: string; badge: BadgeVariant; icon?: LucideIcon }

export const CASE_TYPES: SupportCaseType[] = ['inquiry', 'bug', 'feature', 'other']

export const TYPE_META: Record<SupportCaseType, TypeMeta> = {
  inquiry: { labelKey: 'support.type.inquiry', badge: 'info',    icon: MessageSquare },
  bug:     { labelKey: 'support.type.bug',     badge: 'default', icon: Bug },
  feature: { labelKey: 'support.type.feature', badge: 'purple',  icon: Sparkles },
  other:   { labelKey: 'support.type.other',   badge: 'outline', icon: CircleDot },
}

export interface FlagMeta { labelKey: string; badge: BadgeVariant; icon: LucideIcon }

/** Order = display order on cards (acute always right after the type) */
export const FLAGS: SupportFlag[] = ['isAcute', 'isPrivateHotfix', 'isViewerTopic', 'needsCustomerDocument']

export const FLAG_META: Record<SupportFlag, FlagMeta> = {
  isAcute:               { labelKey: 'support.flags.acute',            badge: 'danger',  icon: Siren },
  isPrivateHotfix:       { labelKey: 'support.flags.privateHotfix',    badge: 'outline', icon: Wrench },
  isViewerTopic:         { labelKey: 'support.flags.viewer',           badge: 'outline', icon: Eye },
  needsCustomerDocument: { labelKey: 'support.flags.customerDocument', badge: 'outline', icon: FileText },
}

/** Sort cases by lane order, then oldest "ball since" first */
export function compareByLane(a: { lane: SupportLane; laneChangedAt: string }, b: { lane: SupportLane; laneChangedAt: string }): number {
  return LANE_META[a.lane].order - LANE_META[b.lane].order || a.laneChangedAt.localeCompare(b.laneChangedAt)
}

/** Demo tickets point to a domain that never resolves (same as the server's mock adapter) */
const DEMO_SDP_URL = 'https://servicedesk.example.invalid'

/** Link to a request in the support system – mirrors requestUrl() of the server adapters */
export function sdpRequestUrl(cfg: SupportTeamSettings | undefined, externalId: string): string | undefined {
  if (!cfg) return undefined
  if (cfg.connection.kind === 'mock') return `${DEMO_SDP_URL}/WorkOrder.do?woMode=viewWO&woID=${encodeURIComponent(externalId)}`
  if (!cfg.connection.baseUrl) return undefined
  return cfg.connection.requestUrlPattern
    .replace(/\{baseUrl\}/g, cfg.connection.baseUrl.replace(/\/+$/, ''))
    .replace(/\{id\}/g, encodeURIComponent(externalId))
}

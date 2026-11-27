import { useTranslation } from 'react-i18next'
import type { SupportLane, SupportOverview } from '@/types'
import { LANE_META, OPEN_LANES } from './supportMeta'
import { ageShort } from './supportFormat'

interface LaneStripProps {
  laneCounts: SupportOverview['laneCounts']
  onSelect: (lane: SupportLane) => void
}

/** Overview: one segment per open lane with count and age of the oldest case. Click → filtered board. */
export default function LaneStrip({ laneCounts, onSelect }: LaneStripProps) {
  const { t } = useTranslation()
  return (
    <div className="surface grid grid-cols-3 overflow-hidden md:grid-cols-6">
      {OPEN_LANES.map((lane, i) => {
        const { count, oldestSince } = laneCounts[lane] ?? { count: 0 }
        const highlight = lane === 'ready_to_return' && count > 0
        const meta = LANE_META[lane]
        return (
          <button
            key={lane}
            type="button"
            onClick={() => onSelect(lane)}
            className={[
              'px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500',
              i > 0 ? 'border-l border-slate-200 dark:border-slate-800' : '',
              highlight
                ? 'bg-emerald-50 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100/70 dark:bg-emerald-500/10 dark:ring-emerald-500/30 dark:hover:bg-emerald-500/15'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/50',
            ].join(' ')}
          >
            <div className={`flex items-center gap-2 text-xs ${highlight ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'}`}>
              <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dotCls}`} />
              <span className="truncate">{t(meta.labelKey)}</span>
            </div>
            <div className="mt-0.5 text-[22px] font-semibold tabular-nums text-slate-900 dark:text-slate-100">{count}</div>
            <div className={`truncate text-xs ${highlight ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-400 dark:text-slate-500'}`}>
              {highlight
                ? t('support.overview.returnNow')
                : count > 0 && oldestSince ? t('support.overview.oldest', { age: ageShort(t, oldestSince) }) : ' '}
            </div>
          </button>
        )
      })}
    </div>
  )
}

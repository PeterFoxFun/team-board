import { useId, type ReactNode } from 'react'

interface SupportSwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  hint?: ReactNode
  disabled?: boolean
  /** bordered = card-like row as in the meeting form; plain = inline (e.g. in the page header) */
  variant?: 'bordered' | 'plain'
}

/**
 * Toggle switch. There is no switch in components/ui, so this reproduces exactly the markup the app
 * already uses inline (MeetingFormModal, TicketDetailModal) instead of inventing a new look.
 */
export default function SupportSwitch({ checked, onChange, label, hint, disabled, variant = 'bordered' }: SupportSwitchProps) {
  const id = useId()
  const wrapper = variant === 'bordered'
    ? 'flex cursor-pointer select-none items-start gap-3 rounded-lg border border-slate-200 p-3 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
    : 'inline-flex cursor-pointer select-none items-center gap-2'
  // has-[:disabled]: also dims the switch when a surrounding <fieldset disabled> disables the input
  return (
    <label htmlFor={id} className={`${wrapper} ${disabled ? 'cursor-not-allowed opacity-60' : ''} has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60`}>
      <span className={`relative inline-flex shrink-0 ${variant === 'bordered' ? 'mt-0.5' : ''}`}>
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="h-5 w-9 rounded-full bg-slate-200 transition-colors peer-checked:bg-indigo-600 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500/70 peer-focus-visible:ring-offset-2 dark:bg-slate-700 dark:peer-checked:bg-indigo-500 dark:peer-focus-visible:ring-offset-slate-900" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
      </span>
      <span className="min-w-0">
        <span className={`block font-medium text-slate-800 dark:text-slate-200 ${variant === 'bordered' ? 'text-sm' : 'text-xs'}`}>{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
      </span>
    </label>
  )
}

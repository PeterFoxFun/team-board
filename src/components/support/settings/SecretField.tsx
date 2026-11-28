import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound, Lock, AlertTriangle } from 'lucide-react'
import Button from '@/components/ui/Button'
import PasswordInput from '@/components/ui/PasswordInput'
import { supportApi, ApiError } from '@/api/client'
import { toast } from '@/store/toast'
import type { SupportMaskedSecret, SupportSecretKind } from '@/types'

interface SecretFieldProps {
  kind: SupportSecretKind
  secret: SupportMaskedSecret
  isAdmin: boolean
  /** SUPPORT_SECRET_KEY is set on the server */
  keyConfigured: boolean
  /** Called after a successful store, so the parent can reload the masked state */
  onStored: () => void
  /** Storing is blocked for now (e.g. unsaved address change that will remove the token) */
  locked?: boolean
}

/**
 * A secret is never shown or sent back – only "stored · •••• 1234".
 * Storing happens immediately (own endpoint), independent of the settings form.
 */
export default function SecretField({ kind, secret, isAdmin, keyConfigured, onStored, locked = false }: SecretFieldProps) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)

  async function store() {
    setSaving(true)
    try {
      await supportApi.setSecret(kind, value.trim())
      toast.success(t('support.settings.secret.stored'))
      setValue('')
      setEditing(false)
      onStored()
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined
      toast.error(code === 'secret_key_missing' ? t('support.settings.secret.keyMissing') : t('common.saveError'))
    } finally {
      setSaving(false)
    }
  }

  if (!isAdmin) {
    return (
      <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
        <Lock className="h-3.5 w-3.5" />
        {secret.set ? t('support.settings.secret.storedMasked', { last4: secret.last4 ?? '••••' }) : t('support.settings.secret.notSet')}
        <span className="text-xs">· {t('support.settings.secret.adminOnly')}</span>
      </p>
    )
  }

  if (!keyConfigured) {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {t('support.settings.secret.keyMissing')}
      </p>
    )
  }

  if (!editing || locked) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <KeyRound className="h-4 w-4 text-slate-400" />
          {secret.unreadable
            ? <span className="text-amber-700 dark:text-amber-300">{t('support.settings.secret.unreadable')}</span>
            : secret.set
              ? <span className="font-mono">{t('support.settings.secret.storedMasked', { last4: secret.last4 ?? '••••' })}</span>
              : t('support.settings.secret.notSet')}
        </span>
        <Button size="sm" variant="secondary" disabled={locked} onClick={() => setEditing(true)}>
          {secret.set ? t('support.settings.secret.replace') : t('support.settings.secret.set')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-start gap-2">
      <div className="min-w-[260px] flex-1">
        <PasswordInput
          autoFocus
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t('support.settings.secret.placeholder')}
          onKeyDown={(e) => { if (e.key === 'Enter' && value.trim()) { e.preventDefault(); void store() } }}
        />
      </div>
      <Button size="md" variant="secondary" onClick={() => { setEditing(false); setValue('') }}>{t('common.cancel')}</Button>
      <Button size="md" variant="secondary" loading={saving} disabled={!value.trim()} onClick={store}>{t('support.settings.secret.store')}</Button>
    </div>
  )
}

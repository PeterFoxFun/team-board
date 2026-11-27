import { useEffect, useState, type InputHTMLAttributes } from 'react'

interface ListInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string[]
  onChange: (value: string[]) => void
}

const parse = (text: string) => text.split(',').map((s) => s.trim()).filter(Boolean)
const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i])

/**
 * Text field for a list of values, separated by commas.
 * Keeps the raw text while typing (so "a, " is not cut back to "a") and only
 * re-syncs from outside when the list itself changes (e.g. demo preset applied).
 */
export default function ListInput({ value, onChange, className = '', ...rest }: ListInputProps) {
  const [text, setText] = useState(value.join(', '))

  useEffect(() => {
    if (!same(parse(text), value)) setText(value.join(', '))
  }, [value]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <input
      {...rest}
      className={`form-input ${className}`}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        const next = parse(e.target.value)
        if (!same(next, value)) onChange(next)
      }}
      onBlur={(e) => {
        setText(parse(text).join(', '))
        rest.onBlur?.(e)
      }}
    />
  )
}

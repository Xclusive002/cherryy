import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react'
import Image from 'next/image'

type ButtonVariant = 'primary' | 'quiet' | 'destructive'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
}

export function Button({
  variant = 'primary',
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      className={`cherry-button cherry-button--${variant} ${className}`}
      type={type}
      {...props}
    />
  )
}

export function IntentTape({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return <span className={`cherry-intent-tape ${className}`}>{children}</span>
}

export function DuotonePhoto({
  src,
  alt,
  className = '',
  width = 1080,
  height = 1080,
}: {
  src: string
  alt: string
  className?: string
  width?: number
  height?: number
}) {
  const [original, setOriginal] = useState(false)
  return (
    <figure className={`cherry-photo ${original ? 'is-original' : ''} ${className}`}>
      <Image src={src} alt={alt} width={width} height={height} unoptimized />
      <button
        className="cherry-photo-toggle"
        type="button"
        aria-label={original ? 'Show the duotone photo' : 'Show the original photo colors'}
        aria-pressed={original}
        onClick={() => setOriginal((value) => !value)}
      >
        {original ? 'Duotone' : 'Original color'}
      </button>
    </figure>
  )
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  hint?: string
  error?: string
}

export function Field({ label, hint, error, id, className = '', ...props }: FieldProps) {
  const generatedId = useId()
  const inputId = id ?? `field-${generatedId}`
  const hintId = hint ? `${inputId}-hint` : undefined
  const errorId = error ? `${inputId}-error` : undefined
  return (
    <div className={`cherry-field ${className}`}>
      <label htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        aria-invalid={Boolean(error)}
        {...props}
      />
      {hint && (
        <span className="cherry-field-hint" id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="cherry-field-error" id={errorId}>
          {error}
        </span>
      )}
    </div>
  )
}

export interface SelectOption {
  label: string
  value: string
}

export function Select({
  label,
  options,
  className = '',
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> & {
  label: string
  options: SelectOption[]
  id?: string
}) {
  const generatedId = useId()
  const selectId = props.id ?? `select-${generatedId}`
  return (
    <div className={`cherry-field ${className}`}>
      <label htmlFor={selectId}>{label}</label>
      <select {...props} id={selectId}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}

export function Chips({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: string[]
  selected: string[]
  onChange: (selected: string[]) => void
}) {
  function toggle(option: string) {
    onChange(
      selected.includes(option)
        ? selected.filter((item) => item !== option)
        : [...selected, option],
    )
  }
  return (
    <fieldset className="cherry-chips">
      <legend>{label}</legend>
      <div className="cherry-chip-list">
        {options.map((option) => (
          <button
            key={option}
            className="cherry-chip"
            type="button"
            aria-pressed={selected.includes(option)}
            onClick={() => toggle(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

export function Sheet({
  heading,
  children,
  className = '',
}: {
  heading: string
  children: ReactNode
  className?: string
}) {
  const headingId = `sheet-${useId()}`
  return (
    <section className={`cherry-sheet ${className}`} aria-labelledby={headingId}>
      <h2 id={headingId}>{heading}</h2>
      {children}
    </section>
  )
}

export function Toast({
  children,
  tone = 'notice',
}: {
  children: ReactNode
  tone?: 'notice' | 'error'
}) {
  return (
    <div
      className={`cherry-toast cherry-toast--${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      {children}
    </div>
  )
}

export function Avatar({
  name,
  src,
  size = 'medium',
}: {
  name: string
  src?: string
  size?: 'small' | 'medium' | 'large'
}) {
  const initials = name.trim().slice(0, 1).toLocaleUpperCase() || '?'
  const dimension = size === 'small' ? 40 : size === 'large' ? 96 : 64
  return (
    <span className={`cherry-avatar cherry-avatar--${size}`} aria-label={name} role="img">
      {src ? <Image src={src} alt="" width={dimension} height={dimension} unoptimized /> : initials}
    </span>
  )
}

export function Skeleton({
  shape = 'text',
  className = '',
}: {
  shape?: 'text' | 'circle' | 'photo'
  className?: string
}) {
  return (
    <span aria-hidden="true" className={`cherry-skeleton cherry-skeleton--${shape} ${className}`} />
  )
}

export function EmptyState({
  heading,
  children,
  action,
}: {
  heading: string
  children: ReactNode
  action?: ReactNode
}) {
  const headingId = `empty-state-${useId()}`
  return (
    <section className="cherry-empty-state" aria-labelledby={headingId}>
      <p className="cherry-empty-mark" aria-hidden="true">
        —
      </p>
      <h2 id={headingId}>{heading}</h2>
      <p>{children}</p>
      {action}
    </section>
  )
}

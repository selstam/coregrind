import { useImperativeHandle, useRef, type ComponentProps } from 'react'
import { Search, X } from 'lucide-react'
import { Icon } from './Icon'
import './searchField.css'

/** The one search field, with a clear button that puts focus back in the field. */
export function SearchField({
  label,
  placeholder = label,
  value,
  onChange,
  className,
  ref,
  ...props
}: {
  /** What it searches, such as "Search plans". It is the accessible name and, by default, the placeholder. */
  label: string
  value: string
  onChange: (value: string) => void
} & Omit<
  ComponentProps<'input'>,
  'type' | 'aria-label' | 'value' | 'onChange'
>) {
  const input = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => input.current!)

  return (
    <div className={className ? `search-field ${className}` : 'search-field'}>
      <Icon icon={Search} />
      <input
        {...props}
        ref={input}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && !props.disabled && (
        <button
          type="button"
          className="search-field__clear"
          aria-label="Clear search"
          onClick={() => {
            onChange('')
            input.current?.focus()
          }}
        >
          <Icon icon={X} />
        </button>
      )}
    </div>
  )
}

import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { EllipsisVertical, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'
import './actionMenu.css'

type ActionMenuTarget =
  /** Runs after the menu has closed and focus is back on the menu button. */
  | { onSelect: () => void; to?: never; href?: never }
  /** A page in the app. */
  | { to: string; state?: unknown; onSelect?: never; href?: never }
  /** A file to download. */
  | { href: string; onSelect?: never; to?: never }

export type ActionMenuItem = ActionMenuTarget & {
  label: string
  /** Names the item for screen readers when the label alone isn't clear. */
  ariaLabel?: string
  icon?: LucideIcon
  /** A short status shown above the item, such as "Published". */
  note?: string
  disabled?: boolean
  /** Red, and always placed last after a divider. */
  danger?: boolean
}

const itemSelector = '[role="menuitem"]:not(:disabled)'
const focusableSelector =
  'a[href], button, input, select, textarea, summary, label, [tabindex="0"]'

/**
 * The "more actions" menu: a button with three vertical dots that opens a list of actions. Pass `false` for actions
 * that don't apply. Focus returns to the button when the menu closes, so a dialog opened by an action gives focus back
 * to the button too.
 */
export function ActionMenu({
  label,
  items,
  className,
}: {
  /** The accessible name of the button and its menu, such as "Actions for Endurance". */
  label: string
  items: (ActionMenuItem | false | null | undefined)[]
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const startAtEnd = useRef(false)
  const id = useId()

  const shown = items.filter((item) => !!item)
  const regular = shown.filter((item) => !item.danger)
  const destructive = shown.filter((item) => item.danger)

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  const openAt = (end: boolean) => {
    startAtEnd.current = end
    setOpen(true)
  }
  const enabledItems = () =>
    Array.from(panel.current?.querySelectorAll<HTMLElement>(itemSelector) ?? [])

  // Keep the panel inside the page, then move focus into it.
  useLayoutEffect(() => {
    const element = panel.current
    const button = trigger.current
    if (!open || !element || !button) return
    element.style.removeProperty('translate')
    element.removeAttribute('data-above')
    const margin = 8
    const box = element.getBoundingClientRect()
    const page = button.closest('main, dialog')?.getBoundingClientRect()
    const overflow =
      box.right - Math.min(page?.right ?? Infinity, window.innerWidth) + margin
    const underflow = Math.max(page?.left ?? 0, 0) + margin - box.left
    const shift = underflow > 0 ? underflow : overflow > 0 ? -overflow : 0
    if (shift) element.style.translate = `${shift}px 0`
    if (
      box.bottom > window.innerHeight - margin &&
      button.getBoundingClientRect().top - box.height > margin
    )
      element.setAttribute('data-above', '')
    const choices = enabledItems()
    const first = startAtEnd.current ? choices.at(-1) : choices[0]
    ;(first ?? element).focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return
      if (root.current?.contains(event.target)) return
      setOpen(false)
      if (event.target.closest(focusableSelector)) return
      // The click itself moves focus off the menu, so give it back afterwards. Scrolling never gets to a click.
      const pending = new AbortController()
      const { signal } = pending
      const cancel = () => pending.abort()
      document.addEventListener(
        'click',
        () => {
          cancel()
          trigger.current?.focus({ preventScroll: true })
        },
        { signal },
      )
      document.addEventListener('pointercancel', cancel, { signal })
      document.addEventListener('pointerdown', cancel, {
        signal,
        capture: true,
      })
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  const onMenuKeyDown = (event: ReactKeyboardEvent) => {
    const choices = enabledItems()
    const current = choices.indexOf(document.activeElement as HTMLElement)
    const next = {
      ArrowDown: (current + 1) % choices.length,
      ArrowUp: current <= 0 ? choices.length - 1 : current - 1,
      Home: 0,
      End: choices.length - 1,
    }[event.key]
    if (next !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      choices[next]?.focus()
    } else if (event.key === ' ' && document.activeElement?.matches('a')) {
      event.preventDefault()
      choices[current]?.click()
    } else if (event.key === 'Tab') {
      // The browser then moves on from the button.
      close()
    }
  }

  const renderItem = (item: ActionMenuItem) => {
    const shared = {
      role: 'menuitem',
      tabIndex: -1,
      className: `action-menu__item${item.danger ? ' action-menu__item--danger' : ''}`,
      'aria-label': item.ariaLabel,
    }
    const content: ReactNode = (
      <>
        {item.icon && <Icon icon={item.icon} />}
        {item.label}
      </>
    )
    const element =
      item.to !== undefined ? (
        <Link {...shared} to={item.to} state={item.state} onClick={close}>
          {content}
        </Link>
      ) : item.href !== undefined ? (
        <a {...shared} href={item.href} download onClick={close}>
          {content}
        </a>
      ) : (
        <button
          {...shared}
          type="button"
          disabled={item.disabled}
          onClick={() => {
            close()
            item.onSelect()
          }}
        >
          {content}
        </button>
      )
    return item.note ? (
      <div key={item.label} role="group" aria-label={item.note}>
        <span className="action-menu__note" aria-hidden="true">
          {item.note}
        </span>
        {element}
      </div>
    ) : (
      <Fragment key={item.label}>{element}</Fragment>
    )
  }

  return (
    <div
      ref={root}
      className={className ? `action-menu ${className}` : 'action-menu'}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="action-menu__trigger"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? close() : openAt(false))}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          openAt(event.key === 'ArrowUp')
        }}
      >
        <Icon icon={EllipsisVertical} />
      </button>
      <div
        ref={panel}
        id={id}
        className="action-menu__panel"
        role="menu"
        aria-label={label}
        tabIndex={-1}
        hidden={!open}
        onKeyDown={onMenuKeyDown}
      >
        {regular.map(renderItem)}
        {regular.length > 0 && destructive.length > 0 && (
          <hr className="action-menu__divider" />
        )}
        {destructive.map(renderItem)}
      </div>
    </div>
  )
}

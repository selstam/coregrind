import {
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Icon } from './Icon'
import './dialog.css'

/** Keeps a focused field clear of the header, which stays in view and can wrap to more lines. */
function reserveHeader(dialog: HTMLDialogElement) {
  const header = dialog.querySelector<HTMLElement>('.dialog__header')!
  dialog.style.scrollPaddingTop = `${header.offsetHeight + 8}px`
}

/**
 * Opens on the first field of a form, on the safe choice when a red button confirms, and otherwise on the dialog
 * itself. The browser would start on the close button.
 */
function open(dialog: HTMLDialogElement) {
  dialog.showModal()
  reserveHeader(dialog)
  const field = '.dialog__body > form :is(input, select, textarea):enabled'
  const safeChoice =
    '.button-row:has(> .button--confirm) > .button:not(.button--danger):enabled'
  const start =
    dialog.querySelector<HTMLElement>(field) ??
    dialog.querySelector<HTMLElement>(safeChoice) ??
    dialog
  start.focus()
}

/**
 * The one dialog. Render it to open it, and stop rendering it to close it. Focus moves in when it opens and returns
 * to where it was when it closes. Escape and the close button call `onClose`; a click on the backdrop does nothing.
 *
 * It is placed at the end of the page, outside the page's own styles, so it looks the same wherever it opens from.
 */
export function Dialog({
  title,
  subtitle,
  icon,
  size,
  controls = 'standard',
  onClose,
  children,
}: {
  title: string
  subtitle?: string
  /** An `Icon` with size `tile`, shown beside the title. */
  icon?: ReactNode
  /**
   * Small (480px) for confirmations, medium (600px) for forms, large (736px) for longer content. `panel` and `wide`
   * are exceptions for the interval editor, beside the workout profile, and the sensors on the training screen.
   */
  size: 'small' | 'medium' | 'large' | 'panel' | 'wide'
  /** Use `training` for dialogs opened from the training screen, which has larger buttons. */
  controls?: 'standard' | 'training'
  /** The rider asked to close it. Ignore the call while the dialog must stay open, such as during a save. */
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()

  // A layout effect, so that the dialog closes while it is still in the page.
  useLayoutEffect(() => {
    const dialog = ref.current!
    const previous = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    open(dialog)
    document.body.style.overflow = 'hidden'
    const observer = new ResizeObserver(() => reserveHeader(dialog))
    observer.observe(dialog.querySelector('.dialog__header')!)
    return () => {
      observer.disconnect()
      dialog.close()
      document.body.style.overflow = overflow
      previous?.focus()
    }
  }, [])

  const dialog = (
    <dialog
      ref={ref}
      className={`dialog dialog--${size}${controls === 'training' ? ' dialog--training' : ''}`}
      tabIndex={-1}
      aria-labelledby={id}
      aria-describedby={subtitle ? `${id}-subtitle` : undefined}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onClose={(event) => {
        // Browsers close a dialog on repeated Escape even when `cancel` is prevented. The app decides, so open it again.
        const element = event.currentTarget
        if (!element.isConnected || element.open) return
        open(element)
        onClose()
      }}
      onKeyDown={(event) => {
        // Pages use Escape too, for example to go back to a list.
        if (event.key === 'Escape') event.stopPropagation()
      }}
    >
      <header className="dialog__header">
        {icon && <span className="dialog__icon">{icon}</span>}
        <div className="dialog__heading">
          <h2 className="dialog__title" id={id}>
            {title}
          </h2>
          {subtitle && (
            <p className="dialog__subtitle" id={`${id}-subtitle`}>
              {subtitle}
            </p>
          )}
        </div>
        <button
          type="button"
          className="dialog__close"
          aria-label="Close"
          onClick={onClose}
        >
          <Icon icon={X} />
        </button>
      </header>
      <div className="dialog__body">{children}</div>
    </dialog>
  )
  // Tests render markup without a page to place it in.
  const page = typeof document === 'undefined' ? undefined : document.body
  return page ? createPortal(dialog, page) : dialog
}

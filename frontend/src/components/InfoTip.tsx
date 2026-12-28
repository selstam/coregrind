import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import './infoTip.css'

/**
 * A "?" button that opens a short explanation. It opens on click, Enter or Space, never on hover alone, and closes
 * on a second click, Escape or a click elsewhere. The text is announced when it opens.
 */
export function InfoTip({
  label,
  children,
}: {
  /** What the explanation is about, used in the button name: "What is CP?". */
  label: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [shift, setShift] = useState(0)
  const root = useRef<HTMLSpanElement>(null)
  const bubble = useRef<HTMLSpanElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !root.current?.contains(event.target as Node)
      )
        setOpen(false)
    }
    document.addEventListener('keydown', close)
    document.addEventListener('pointerdown', close)
    return () => {
      document.removeEventListener('keydown', close)
      document.removeEventListener('pointerdown', close)
    }
  }, [open])

  // Keep the bubble inside the window.
  useLayoutEffect(() => {
    if (!open || !bubble.current) return
    const box = bubble.current.getBoundingClientRect()
    const margin = 8
    const overflow = box.right - (window.innerWidth - margin)
    const underflow = margin - box.left
    setShift(overflow > 0 ? -overflow : underflow > 0 ? underflow : 0)
  }, [open])

  return (
    <span className="info-tip" ref={root}>
      <button
        type="button"
        className="info-tip__button"
        aria-label={`What is ${label}?`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setShift(0)
          setOpen(!open)
        }}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle
            cx="8"
            cy="8"
            r="7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path
            d="M6.1 6.2a1.9 1.9 0 0 1 3.7.5c0 1.3-1.8 1.6-1.8 2.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <circle cx="8" cy="11.6" r="0.85" fill="currentColor" />
        </svg>
      </button>
      <span id={id} role="status" className="info-tip__live">
        {open && (
          <span
            ref={bubble}
            className="info-tip__bubble"
            style={shift ? { transform: `translateX(${shift}px)` } : undefined}
          >
            {children}
          </span>
        )}
      </span>
    </span>
  )
}

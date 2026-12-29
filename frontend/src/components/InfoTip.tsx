import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import './infoTip.css'
import { CircleQuestionMark } from 'lucide-react'
import { Icon } from './Icon'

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
        <Icon icon={CircleQuestionMark} size="small" />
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

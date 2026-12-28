/** Small line icons for plan facts and sessions. They inherit the text colour and are hidden from screen readers. */

export function CalendarIcon({ className = 'plan-icon' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="12" height="11" rx="1.75" />
        <path d="M2 6.5h12M5.25 1.5v3M10.75 1.5v3" />
      </g>
    </svg>
  )
}

export function SessionsIcon() {
  return (
    <svg className="plan-icon" viewBox="0 0 16 16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <path d="M8 1.75 14.25 5 8 8.25 1.75 5Z" />
        <path d="m1.75 8 6.25 3.25L14.25 8M1.75 11l6.25 3.25L14.25 11" strokeLinecap="round" />
      </g>
    </svg>
  )
}

export function ClockIcon() {
  return (
    <svg className="plan-icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

export function BikeIcon() {
  return (
    <svg className="plan-icon plan-icon--bike" viewBox="0 0 24 16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="5" cy="11" r="4" />
        <circle cx="19" cy="11" r="4" />
        <path d="M5 11l4-7h6l4 7M9 4l3.5 7H19M11 2.5h3" />
      </g>
    </svg>
  )
}

/** Line icons for calendar actions. They inherit the text colour and are hidden from screen readers. */

const paths = {
  calendarAdd: 'M5 5h14a2 2 0 0 1 2 2v5M3 10h18M8 3v4M16 3v4M5 5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7M18 15v6M15 18h6',
  calendarPause: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4M10 13.5v4M14 13.5v4',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.5l2.5 2.5L16 9.5',
  off: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12h8',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5',
  chevron: 'M6 9l6 6 6-6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  refresh: 'M20 11a8 8 0 0 0-14-5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4',
  disable: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
}

export function SubscriptionIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="subscription-icon" data-icon={name} viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

import { useId, useState, type ReactNode } from 'react'
import { defaultSettingsPath } from '../features/settings/sections'

export interface NavigationItem {
  label: string
  path: string
  icon: string
}
export interface NavigationGroup {
  label: string
  icon: string
  items: NavigationItem[]
}

/** Training looks ahead (what to ride and when); Athlete looks back (what you rode and what you can do). */
export const navigation: (NavigationItem | NavigationGroup)[] = [
  { label: 'Dashboard', path: '/', icon: '◫' },
  {
    label: 'Training',
    icon: '◷',
    items: [
      { label: 'Calendar', path: '/calendar', icon: '▦' },
      { label: 'Plans', path: '/plans', icon: '☰' },
    ],
  },
  {
    label: 'Athlete',
    icon: '◐',
    items: [
      { label: 'Performance', path: '/performance', icon: '◔' },
      { label: 'Rides', path: '/rides', icon: '⌁' },
    ],
  },
  { label: 'Social', path: '/social', icon: '👥' },
  { label: 'Library', path: '/library', icon: '▤' },
  { label: 'Devices', path: '/devices', icon: '◎' },
  { label: 'Settings', path: defaultSettingsPath, icon: '⚙' },
]

export const isGroup = (
  entry: NavigationItem | NavigationGroup,
): entry is NavigationGroup => 'items' in entry

export const isWithin = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(`${path}/`)

/** A collapsible group heading. It starts open while one of its pages is shown. */
export function NavigationGroupSection({
  group,
  pathname,
  children,
}: {
  group: NavigationGroup
  pathname: string
  children: ReactNode
}) {
  const current = group.items.some((item) => isWithin(pathname, item.path))
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? current
  const id = useId()
  return (
    <div className="navigation__group">
      <button
        type="button"
        className={`navigation__link navigation__group-toggle${current && !open ? ' is-active' : ''}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setToggled(!open)}
      >
        <span className="navigation__icon" aria-hidden="true">
          {group.icon}
        </span>
        {group.label}
        <span className="navigation__chevron" aria-hidden="true">
          ▾
        </span>
      </button>
      <div id={id} className="navigation__group-items" hidden={!open}>
        {children}
      </div>
    </div>
  )
}

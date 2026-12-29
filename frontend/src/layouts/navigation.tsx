import { useId, useState, type ReactNode } from 'react'
import {
  Calendar,
  ChartLine,
  ChevronDown,
  ClipboardList,
  Dumbbell,
  LayoutDashboard,
  Library,
  Medal,
  PersonCycling,
  Radio,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { Icon } from '../components/Icon'
import { defaultSettingsPath } from '../features/settings/sections'

export interface NavigationItem {
  label: string
  path: string
  icon: LucideIcon
}
export interface NavigationGroup {
  label: string
  icon: LucideIcon
  items: NavigationItem[]
}

/** Training looks ahead (what to ride and when); Athlete looks back (what you rode and what you can do). */
export const navigation: (NavigationItem | NavigationGroup)[] = [
  { label: 'Dashboard', path: '/', icon: LayoutDashboard },
  {
    label: 'Training',
    icon: Dumbbell,
    items: [
      { label: 'Calendar', path: '/calendar', icon: Calendar },
      { label: 'Plans', path: '/plans', icon: ClipboardList },
    ],
  },
  {
    label: 'Athlete',
    icon: Medal,
    items: [
      { label: 'Performance', path: '/performance', icon: ChartLine },
      { label: 'Rides', path: '/rides', icon: PersonCycling },
    ],
  },
  { label: 'Social', path: '/social', icon: Users },
  { label: 'Library', path: '/library', icon: Library },
  { label: 'Devices', path: '/devices', icon: Radio },
  { label: 'Settings', path: defaultSettingsPath, icon: Settings },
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
        <Icon icon={group.icon} />
        {group.label}
        <Icon icon={ChevronDown} className="expand-icon" />
      </button>
      <div id={id} className="navigation__group-items" hidden={!open}>
        {children}
      </div>
    </div>
  )
}

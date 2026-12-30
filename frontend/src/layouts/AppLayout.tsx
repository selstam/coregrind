import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router-dom'
import { History, Menu, ShieldUser } from 'lucide-react'
import { fetchApplicationInfo } from '../api/info'
import { buildInfo } from '../app/buildInfo'
import { useNavigationStore } from '../stores/navigationStore'
import { BrandLogo } from '../components/BrandLogo'
import {
  isGroup,
  navigation,
  NavigationGroupSection,
  type NavigationItem,
} from './navigation'
import { AccountMenu } from '../features/account/AccountMenu'
import { useSession } from '../features/account/SessionProvider'
import { DeviceIndicators } from '../features/devices/DeviceIndicators'
import { useIncomingRequestCount } from '../features/social/friendQueries'
import { useActivityUpdates } from '../features/training/activityQueries'
import { useRecoverySessions } from '../features/training/recoverySessions'
import {
  readManagementLocation,
  rememberManagementLocation,
} from '../features/account/managementLocation'
import {
  defaultSettingsPath,
  isSettingsPath,
} from '../features/settings/sections'
import { Button } from '../components/Button'
import { Icon } from '../components/Icon'
import { UpdateNotice } from '../components/UpdateNotice'

function NavigationContent({
  backendStatus,
  pendingRequests,
  recoveryCount,
  showAdmin,
  onNavigate,
}: {
  backendStatus: 'Checking…' | 'Online' | 'Unavailable'
  pendingRequests: number
  recoveryCount: number
  showAdmin: boolean
  onNavigate: () => void
}) {
  const { pathname } = useLocation()
  const canOpenChangelog = pathname !== '/onboarding'
  const releaseLabel = (
    <>
      <span className="status-indicator" aria-hidden="true" />
      <span>
        Orange Spark ·{' '}
        <span className={canOpenChangelog ? 'sidebar__version' : undefined}>
          {buildInfo.version}
        </span>
      </span>
    </>
  )
  const link = (item: NavigationItem, child = false) => (
    <NavLink
      key={item.path}
      to={item.path}
      end={item.path === '/'}
      aria-label={
        item.path === '/social' && pendingRequests > 0
          ? `Social, ${requestCountLabel(pendingRequests)}`
          : undefined
      }
      className={({ isActive }) => {
        const isCurrentSection =
          item.path === defaultSettingsPath && isSettingsPath(pathname)
        return `navigation__link${child ? ' navigation__link--child' : ''}${isActive || isCurrentSection ? ' is-active' : ''}`
      }}
      onClick={onNavigate}
    >
      <Icon icon={item.icon} />
      {item.label}
      {item.path === '/social' && pendingRequests > 0 && (
        <span aria-hidden="true" className="navigation__badge">
          {pendingRequests}
        </span>
      )}
    </NavLink>
  )

  return (
    <>
      <NavLink
        className="wordmark"
        to="/"
        onClick={onNavigate}
        aria-label="CoreGrind dashboard"
      >
        <BrandLogo decorative />
      </NavLink>
      <p className="sidebar__tagline">EARN EVERY WATT.</p>
      <nav className="navigation" aria-label="Main navigation">
        {recoveryCount > 0 && (
          <NavLink
            to="/recovery"
            className={({ isActive }) =>
              `navigation__link navigation__link--recovery${isActive ? ' is-active' : ''}`
            }
            aria-label={`Recovery, ${recoveryCount} unfinished ${recoveryCount === 1 ? 'session' : 'sessions'}`}
            onClick={onNavigate}
          >
            <Icon icon={History} className="navigation__recovery-icon" />
            Recovery
            <span className="navigation__badge" aria-hidden="true">
              {recoveryCount}
            </span>
          </NavLink>
        )}
        {navigation.map((entry) =>
          isGroup(entry) ? (
            <NavigationGroupSection
              key={entry.label}
              group={entry}
              pathname={pathname}
            >
              {entry.items.map((item) => link(item, true))}
            </NavigationGroupSection>
          ) : (
            link(entry)
          ),
        )}
      </nav>
      <div className="sidebar__footer">
        {showAdmin && (
          <nav className="sidebar__admin" aria-label="Administration">
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                `navigation__link${isActive ? ' is-active' : ''}`
              }
              onClick={onNavigate}
            >
              <Icon icon={ShieldUser} />
              Admin
            </NavLink>
          </nav>
        )}
        <div className="sidebar__status">
          <div className="sidebar__build" title={buildInfo.buildId}>
            {canOpenChangelog ? (
              <NavLink
                to="/changelog"
                onClick={onNavigate}
                aria-label={`Orange Spark · ${buildInfo.version}, What’s new`}
              >
                {releaseLabel}
              </NavLink>
            ) : releaseLabel}
          </div>
          <div className="sidebar__api-status" role="status">
            <span>Backend API</span>
            <span className="sidebar__api-state">
              <span
                className={`status-indicator${backendStatus === 'Online' ? ' status-indicator--online' : ''}`}
                aria-hidden="true"
              />
              {backendStatus}
            </span>
          </div>
        </div>
      </div>
    </>
  )
}

const requestCountLabel = (count: number) =>
  `${count} pending friend ${count === 1 ? 'request' : 'requests'}`

export function AppLayout() {
  const { session } = useSession()
  const pendingRequests = useIncomingRequestCount(session?.id)
  useActivityUpdates()
  const { recoverable } = useRecoverySessions(session!.id)
  const { pathname, search, hash, key } = useLocation()
  const recoveryCount = pathname === '/onboarding' ? 0 : recoverable.length
  const showAdmin = session?.isAdmin === true && pathname !== '/onboarding'
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const lastLocationKey = useRef<string>(null)

  useEffect(() => {
    if (!session || lastLocationKey.current === key) return
    const entering = lastLocationKey.current === null
    lastLocationKey.current = key
    if (
      entering &&
      navigationType === 'POP' &&
      pathname === '/' &&
      !search &&
      !hash
    ) {
      const saved = readManagementLocation(session.id)
      if (saved !== '/') {
        void navigate(saved, { replace: true })
        return
      }
    }
    rememberManagementLocation(session.id, pathname)
  }, [session, pathname, search, hash, key, navigate, navigationType])

  const backend = useQuery({
    queryKey: ['application-info'],
    queryFn: fetchApplicationInfo,
  })
  const backendStatus = backend.isPending
    ? 'Checking…'
    : backend.isSuccess
      ? 'Online'
      : 'Unavailable'
  const isOpen = useNavigationStore((state) => state.mobileNavigationOpen)
  const toggle = useNavigationStore((state) => state.toggleMobileNavigation)
  const close = useNavigationStore((state) => state.closeMobileNavigation)
  const drawer = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = drawer.current
    if (isOpen && dialog && !dialog.open) dialog.showModal()
    if (!isOpen && dialog?.open) dialog.close()
    if (!isOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [isOpen])

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 641px)')
    const onResize = () => {
      if (desktop.matches) close()
    }
    desktop.addEventListener('change', onResize)
    return () => desktop.removeEventListener('change', onResize)
  }, [close])

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar sidebar--desktop">
        <NavigationContent
          backendStatus={backendStatus}
          pendingRequests={pendingRequests}
          recoveryCount={recoveryCount}
          showAdmin={showAdmin}
          onNavigate={close}
        />
      </aside>
      <dialog
        ref={drawer}
        id="mobile-navigation"
        className="mobile-navigation"
        aria-label="Navigation"
        onCancel={close}
        onClose={close}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          const controls = event.currentTarget.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href]',
          )
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last?.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first?.focus()
          }
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) close()
        }}
      >
        <div className="sidebar sidebar--mobile">
          <Button
            variant="secondary"
            className="drawer-close"
            onClick={close}
            autoFocus
          >
            Close navigation
          </Button>
          <NavigationContent
            backendStatus={backendStatus}
            pendingRequests={pendingRequests}
            recoveryCount={recoveryCount}
            showAdmin={showAdmin}
            onNavigate={close}
          />
        </div>
      </dialog>
      <div className="main-column">
        <header className="topbar">
          <button
            className="menu-toggle"
            onClick={toggle}
            aria-label={
              pendingRequests
                ? `Open navigation, ${requestCountLabel(pendingRequests)}`
                : 'Open navigation'
            }
            aria-expanded={isOpen}
            aria-controls="mobile-navigation"
          >
            <Icon icon={Menu} />
            {pendingRequests > 0 && (
              <span aria-hidden="true" className="navigation__badge">{pendingRequests}</span>
            )}
          </button>
          <span className="topbar__label">INDOOR CYCLING PLATFORM</span>
          <NavLink
            className="mobile-brand"
            to="/"
            aria-label="CoreGrind dashboard"
            onClick={close}
          >
            <BrandLogo variant="symbol" decorative />
          </NavLink>
          <div className="topbar__actions">
            {pathname !== '/onboarding' && <DeviceIndicators linkToDevices />}
            <AccountMenu />
          </div>
        </header>
        <UpdateNotice />
        <main className="content" id="main-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}

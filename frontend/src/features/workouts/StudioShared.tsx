import { PageBreadcrumb } from '../../components/PageBreadcrumb'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import type { Issue } from '@coregrind/workout-core'

export function WorkoutLayout() {
  const { pathname } = useLocation()
  const editing = /\/(?:new|edit)\/?$/i.test(pathname)
  return (
    <section className="workout-studio">
      {editing && (
        <nav className="studio-nav" aria-label="Library">
          <NavLink to="/library" end>
            Library
          </NavLink>
          <NavLink to="/library/new">Create workout</NavLink>
          <NavLink to="/library/blocks">Block library</NavLink>
          <NavLink to="/library/import">Import workouts</NavLink>
          <NavLink to="/library/recycle-bin">Recycle bin</NavLink>
        </nav>
      )}
      <Outlet />
    </section>
  )
}
export function StudioHeading({
  title,
  children,
}: {
  title: string
  children?: ReactNode
}) {
  return (
    <>
      <PageBreadcrumb
        current={title}
        parent={{ label: 'Library', to: '/library' }}
      />
      <header className="studio-heading studio-heading--page">
        <h1>{title}</h1>
        {children && <div className="studio-actions">{children}</div>}
      </header>
    </>
  )
}
export function Status({
  error,
  retry,
}: {
  error: Error | null
  retry?: () => void
}) {
  return (
    <div className="studio-panel" role={error ? 'alert' : 'status'}>
      <p>{error?.message ?? 'Loading your library…'}</p>
      {error && retry && (
        <button className="secondary-button" onClick={retry}>
          Try again
        </button>
      )}
      {error && 'status' in error && error.status === 401 && (
        <Link className="secondary-button" to="/login">
          Sign in
        </Link>
      )}
    </div>
  )
}
export function Issues({ issues }: { issues: Issue[] }) {
  if (!issues.length) return null
  return (
    <div className="studio-issues" aria-live="polite">
      <ul>
        {issues.slice(0, 30).map((i, n) => (
          <li
            key={`${i.path}-${n}`}
            className={i.severity === 'error' ? 'studio-error' : ''}
          >
            <strong>
              {i.severity === 'error' ? 'Error' : 'Check'}
              {i.path ? ` · ${i.path}` : ''}:
            </strong>{' '}
            {i.message}
          </li>
        ))}
      </ul>
      {issues.length > 30 && (
        <p>Showing the first 30 of {issues.length} notices.</p>
      )}
    </div>
  )
}
export function Modal({
  title,
  children,
  onCancel,
  className = '',
}: {
  title: string
  children: ReactNode
  onCancel: () => void
  className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!,
      previous = document.activeElement as HTMLElement | null
    element.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      element.close()
      document.body.style.overflow = overflow
      previous?.focus()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className={`studio-dialog ${className}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.stopPropagation()
      }}
    >
      <header className="studio-heading">
        <h2>{title}</h2>
        <button
          className="secondary-button"
          onClick={onCancel}
          aria-label={`Close ${title}`}
        >
          ×
        </button>
      </header>
      {children}
    </dialog>
  )
}

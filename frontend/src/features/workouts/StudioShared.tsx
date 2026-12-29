import { NavLink, Outlet } from 'react-router-dom'
import type { Issue } from '@coregrind/workout-core'
import { ButtonLink } from '../../components/Button'
import { PageHeader } from '../../components/PageHeader'
import { libraryParent } from './browseReturn'

export function WorkoutLayout() {
  return (
    <section className="workout-studio">
      <Outlet />
    </section>
  )
}

/** The header of the workout and block editor, with the library tabs below the title. */
export function EditorHeader({
  title,
  kind,
}: {
  title: string
  kind: 'workout' | 'block'
}) {
  const parent = libraryParent(kind === 'block' ? 'blocks' : 'mine')
  return (
    <>
      <PageHeader
        title={title}
        parent={parent}
        actions={
          <ButtonLink variant="secondary" to={parent.to}>
            Close
          </ButtonLink>
        }
      />
      <nav className="studio-nav" aria-label="Library">
        <NavLink to="/library" end>
          Library
        </NavLink>
        <NavLink to="/library/new">Create workout</NavLink>
        <NavLink to="/library/blocks">Block library</NavLink>
        <NavLink to="/library/import">Import workouts</NavLink>
        <NavLink to="/library/recycle-bin">Recycle bin</NavLink>
      </nav>
    </>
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

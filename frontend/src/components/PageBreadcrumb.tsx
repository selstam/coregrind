import { Link } from 'react-router-dom'

export function PageBreadcrumb({
  current,
  parent,
  home = false,
}: {
  current: string
  parent?: { label: string; to: string; compactLabel?: string }
  home?: boolean
}) {
  return (
    <nav className="page-breadcrumb" aria-label="Breadcrumb">
      {!home && (
        <>
          <Link to="/">CoreGrind</Link>
          <span aria-hidden="true">›</span>
        </>
      )}
      {parent && (
        <>
          <Link to={parent.to}>
            {parent.compactLabel ? (
              <>
                <span className="page-breadcrumb__compact">
                  {parent.compactLabel}
                </span>
                <span className="page-breadcrumb__detail">{parent.label}</span>
              </>
            ) : (
              parent.label
            )}
          </Link>
          <span
            className={parent.compactLabel ? 'page-breadcrumb__detail' : undefined}
            aria-hidden="true"
          >
            ›
          </span>
        </>
      )}
      <span
        className={parent?.compactLabel ? 'page-breadcrumb__detail' : undefined}
        aria-current="page"
      >
        {current}
      </span>
    </nav>
  )
}

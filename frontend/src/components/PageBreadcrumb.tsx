import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Icon } from './Icon'

export interface BreadcrumbParent {
  label: string
  to: string
  compactLabel?: string
  /** Returned to the parent page, so it can restore its filters, scroll position or focus. */
  state?: unknown
  /** Replaces this page in the history instead of adding the parent after it. */
  replace?: boolean
}

export function PageBreadcrumb({
  current,
  parent,
  home = false,
}: {
  current: string
  parent?: BreadcrumbParent
  home?: boolean
}) {
  return (
    <nav className="page-breadcrumb" aria-label="Breadcrumb">
      {!home && (
        <>
          <Link to="/">CoreGrind</Link>
          <Icon icon={ChevronRight} size="small" />
        </>
      )}
      {parent && (
        <>
          <Link to={parent.to} state={parent.state} replace={parent.replace}>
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
          <Icon
            icon={ChevronRight}
            size="small"
            className={parent.compactLabel ? 'page-breadcrumb__detail' : undefined}
          />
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

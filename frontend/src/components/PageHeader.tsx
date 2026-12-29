import type { ReactNode, Ref } from 'react'
import { PageBreadcrumb, type BreadcrumbParent } from './PageBreadcrumb'
import './pageHeader.css'

/**
 * The header of every page inside the app layout except onboarding: breadcrumb, title, optional subtitle and actions. It is the first thing on the
 * page and stays while the page loads or fails, so tabs, notices and messages go below it.
 */
export function PageHeader({
  title,
  parent,
  home,
  overline,
  subtitle,
  actions,
  titleId,
  titleRef,
}: {
  title: string
  /** The page the breadcrumb goes back to, when it is not a page from the menu. */
  parent?: BreadcrumbParent
  /** Dashboard only: the breadcrumb is CoreGrind itself. */
  home?: boolean
  /** Replaces the breadcrumb where there is nothing to go back to, such as the summary after a workout. */
  overline?: string
  subtitle?: ReactNode
  actions?: ReactNode
  titleId?: string
  /** Pass a ref to move focus to the title after navigation. */
  titleRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <header className="page-header">
      {overline ? (
        <p className="page-header__overline">{overline}</p>
      ) : (
        <PageBreadcrumb
          current={home ? 'CoreGrind' : title}
          parent={parent}
          home={home}
        />
      )}
      <div className="page-header__row">
        <div className="page-header__text">
          <h1
            className="page-header__title"
            id={titleId}
            ref={titleRef}
            tabIndex={titleRef ? -1 : undefined}
          >
            {title}
          </h1>
          {subtitle && <div className="page-header__subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
    </header>
  )
}

import { useEffect, useRef } from 'react'
import { PageBreadcrumb } from '../components/PageBreadcrumb'
import type { ReleaseNotes } from '../features/changelog/releaseNotes'
import './changelog.css'

declare const __COREGRIND_RELEASE_NOTES__: ReleaseNotes[]

const releaseDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'long',
  timeZone: 'UTC',
})

export function ChangelogPage() {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <div className="page changelog-page">
      <PageBreadcrumb current="What’s new" />
      <h1 className="page-title" ref={heading} tabIndex={-1}>
        What’s new
      </h1>
      {__COREGRIND_RELEASE_NOTES__.length ? (
        <div className="changelog-page__releases">
          {__COREGRIND_RELEASE_NOTES__.map((release) => (
            <article key={release.title} className="changelog-release">
              <h2>{release.title}</h2>
              {release.date && (
                <p className="changelog-release__date">
                  {release.date.label}{' '}
                  <time dateTime={release.date.value}>
                    {releaseDate.format(new Date(release.date.value))}
                  </time>
                </p>
              )}
              {release.groups.map((group) => (
                <section key={group.title}>
                  <h3>{group.title}</h3>
                  <ul className="changelog-release__entries" role="list">
                    {group.items.map((item) => (
                      <li key={item.text}>
                        {item.commits.length > 0 && (
                          <span className="changelog-release__commits">
                            {item.commits.map((commit) => (
                              <code key={commit}>{commit}</code>
                            ))}
                          </span>
                        )}
                        <span>{item.text}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </article>
          ))}
        </div>
      ) : (
        <p>No release notes are available yet.</p>
      )}
    </div>
  )
}

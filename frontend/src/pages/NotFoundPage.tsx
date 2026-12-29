import type { ReactNode } from 'react'
import { BrandLogo } from '../components/BrandLogo'
import { Button, ButtonLink } from '../components/Button'

function MessageCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="account-shell">
      <section className="account-card" aria-labelledby="route-message-heading">
        <BrandLogo variant="full" />
        <h1 id="route-message-heading">{title}</h1>
        {children}
      </section>
    </main>
  )
}

/** Shown for an address that matches no page, signed in or not. */
export function NotFoundPage() {
  return (
    <MessageCard title="Page not found">
      <p>This address does not match a page in CoreGrind. Check the link, or continue from the Dashboard.</p>
      <ButtonLink variant="primary" to="/">Go to Dashboard</ButtonLink>
    </MessageCard>
  )
}

/** Replaces React Router's developer error screen when a page fails to load or render. */
export function RouteErrorPage() {
  return (
    <MessageCard title="Something went wrong">
      <p role="alert">This page could not be shown. Reload it, or continue from the Dashboard.</p>
      <div className="route-message__actions">
        <ButtonLink variant="primary" to="/">Go to Dashboard</ButtonLink>
        <Button variant="secondary" type="button" onClick={() => window.location.reload()}>
          Reload page
        </Button>
      </div>
    </MessageCard>
  )
}

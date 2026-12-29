import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { LibraryItem } from '../../api/library'
import { PublishReview } from './PublicationActions'

vi.mock('../account/SessionProvider', () => ({ useSession: () => ({ session: { id: 'rider' } }) }))
vi.mock('../profile/ProfileProvider', () => ({ useProfile: () => ({ profile: { values: { firstName: 'Robin', lastName: '', displayName: '' } } }) }))
vi.mock('./WorkoutProfile', () => ({ MiniProfile: () => null }))

it('offers Cancel beside Publish', () => {
  const item = { id: 'easy', name: 'Easy Hour', document: { tags: [] } } as unknown as LibraryItem
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <PublishReview items={[item]} close={() => {}} />
    </QueryClientProvider>,
  )

  expect(html).toMatch(/>Cancel<\/button><button[^>]*>Publish<\/button>/)
  expect(html).not.toContain('>Close</button>')
})

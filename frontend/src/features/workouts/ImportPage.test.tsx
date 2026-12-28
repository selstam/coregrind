import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { WorkoutLayout } from './StudioShared'
import { ImportPage } from './ImportPage'

vi.mock('../account/SessionProvider', () => ({
  useSession: () => ({ session: { id: 'import-test-account' } }),
}))

it('uses the library navigation and exposes a keyboard-operable multi-file picker', () => {
  const markup = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/library/import']}>
        <Routes>
          <Route path="/library" element={<WorkoutLayout />}>
            <Route path="import" element={<ImportPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )

  expect(markup).toContain('aria-label="Library"')
  expect(markup).not.toContain('class="studio-nav"')
  expect(markup).toContain('Drag and drop workout files here')
  expect(markup).toMatch(/<button type="button"[^>]*>Choose files<\/button>/)
  expect(markup).toMatch(
    /<input type="file" hidden="" multiple=""[^>]*accept="\.cgw,\.json,\.zwo/,
  )
})

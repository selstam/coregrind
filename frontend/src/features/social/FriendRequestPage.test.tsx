import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SocialPerson } from './friendQueries'
import { FriendRequestPage } from './FriendRequestPage'

const hooks = vi.hoisted(() => ({
  useFriends: vi.fn(),
  useFriendAction: vi.fn(),
}))

vi.mock('./friendQueries', () => hooks)

const id = '123e4567-e89b-42d3-a456-426614174000'
const person: SocialPerson = {
  id: 'rider-1',
  displayName: 'A Rider',
  avatarVersion: null,
  relationship: 'incoming',
  requestId: id,
}

function render() {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/social/requests/${id}`]}>
      <Routes>
        <Route path="/social/requests/:requestId" element={<FriendRequestPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('friend request page', () => {
  beforeEach(() => {
    hooks.useFriendAction.mockReturnValue({ isPending: false, isError: false, mutate: vi.fn() })
    hooks.useFriends.mockReturnValue({
      isPending: false,
      isError: false,
      data: { incoming: [person], outgoing: [], friends: [] },
      refetch: vi.fn(),
    })
  })

  it('shows the incoming sender and available decisions', () => {
    const html = render()
    expect(html).toContain('A Rider')
    expect(html).toContain('>Accept</button>')
    expect(html).toContain('>Decline</button>')
  })

  it('shows loading and retryable load errors', () => {
    hooks.useFriends.mockReturnValueOnce({ isPending: true, isError: false })
    expect(render()).toContain('Loading friend request…')
    hooks.useFriends.mockReturnValueOnce({ isPending: false, isError: true, refetch: vi.fn() })
    const html = render()
    expect(html).toContain('Couldn’t load this friend request.')
    expect(html).toContain('Try again')
  })

  it('shows already-friends and unavailable states', () => {
    hooks.useFriends.mockReturnValueOnce({
      isPending: false,
      isError: false,
      data: { incoming: [], outgoing: [], friends: [{ ...person, relationship: 'friends' }] },
    })
    expect(render()).toContain('You and A Rider are already friends.')
    hooks.useFriends.mockReturnValueOnce({
      isPending: false,
      isError: false,
      data: { incoming: [], outgoing: [], friends: [] },
    })
    expect(render()).toContain('This request is no longer available, or it was sent to a different account.')
  })
})

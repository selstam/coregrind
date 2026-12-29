import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { newDocument, type WorkoutDocument } from '@coregrind/workout-core'
import type { WorkoutDraft } from './drafts'
import { DraftSlot } from './draftSlot'
import { RecoverDraftDialog } from './RecoverDraftDialog'

const named = (name: string): WorkoutDocument => ({ ...newDocument('workout'), name })
const earlier = named('Earlier draft')
const draftOf = (document: WorkoutDocument): WorkoutDraft => ({
  ownerId: 'rider', key: 'new-workout', document, baseRevision: 0, updatedAtUtc: '2026-12-29T12:00:00Z',
})
let stored: WorkoutDocument | undefined
let slot: DraftSlot

beforeEach(() => {
  stored = earlier
  slot = new DraftSlot('rider', 'new-workout', {
    loadDraft: async () => stored && draftOf(stored),
    storeDraft: async (_owner, _key, document) => { stored = document },
    removeDraft: async () => { stored = undefined },
  })
})

function buttons(node: ReactNode): ReactElement<{ children: ReactNode; onClick: () => void }>[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ children: ReactNode; onClick: () => void }>(child)) return []
    return typeof child.props.onClick === 'function' ? [child] : buttons(child.props.children)
  })
}

it('tells closing, discarding and recovering apart', () => {
  const onClose = vi.fn(), onDiscard = vi.fn(), onRecover = vi.fn()
  const dialog = RecoverDraftDialog({
    updatedAtUtc: '2026-12-29T12:00:00Z', serverChanged: false, onClose, onDiscard, onRecover,
  })
  const click = (label: string) =>
    buttons(dialog.props.children).find((button) => button.props.children === label)!.props.onClick()

  // Dialog calls this for Escape and for the close button.
  dialog.props.onClose()
  expect([onClose, onDiscard, onRecover].map((f) => f.mock.calls.length)).toEqual([1, 0, 0])
  click('Discard draft')
  expect([onClose, onDiscard, onRecover].map((f) => f.mock.calls.length)).toEqual([1, 1, 0])
  click('Recover draft')
  expect([onClose, onDiscard, onRecover].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
})

it('keeps a found draft while the question is still open', async () => {
  expect((await slot.find(() => true))?.document).toBe(earlier)
  expect(slot.keepsEarlierDraft).toBe(true)
  // An imported workout counts as unsaved at once, so Back can lead to saving or leaving before the rider has answered.
  await slot.store(named('Imported workout'), 0)
  expect(stored).toBe(earlier)
  await slot.clear()
  expect(stored).toBe(earlier)
})

it('does not keep a draft that needs no question', async () => {
  expect(await slot.find(() => false)).toBeNull()
  expect(slot.keepsEarlierDraft).toBe(false)
  await slot.clear()
  expect(stored).toBeUndefined()
  expect(await slot.find(() => true)).toBeNull()
  expect(slot.keepsEarlierDraft).toBe(false)
})

it('replaces the draft once the rider edits the workout', async () => {
  await slot.find(() => true)
  slot.edited()
  const edit = named('Edited workout')
  await slot.store(edit, 0)
  expect(stored).toBe(edit)
  await slot.clear()
  expect(stored).toBeUndefined()
})

it('deletes the draft on discard and autosaves again', async () => {
  await slot.find(() => true)
  await slot.discard()
  expect(stored).toBeUndefined()
  const next = named('Next workout')
  await slot.store(next, 0)
  expect(stored).toBe(next)
})

it('still keeps the draft when deleting it fails', async () => {
  const failing = new DraftSlot('rider', 'new-workout', {
    loadDraft: async () => draftOf(earlier),
    storeDraft: async () => {},
    removeDraft: async () => { throw new Error('Storage is unavailable') },
  })
  await failing.find(() => true)
  await expect(failing.discard()).rejects.toThrow('Storage is unavailable')
  expect(failing.keepsEarlierDraft).toBe(true)
})

it('releases a recovered draft, so later saves and discards work again', async () => {
  await slot.find(() => true)
  slot.recovered()
  expect(stored).toBe(earlier)
  const edit = named('Recovered and edited')
  await slot.store(edit, 0)
  expect(stored).toBe(edit)
  await slot.clear()
  expect(stored).toBeUndefined()
})

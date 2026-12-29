import type { WorkoutDocument } from '@coregrind/workout-core'
import { loadDraft, removeDraft, storeDraft, type WorkoutDraft } from './drafts'
import type { WorkoutFocus } from './workoutFocus'

/**
 * The one stored draft of the workout or block in the editor.
 *
 * A found draft is kept from the moment it is found, while the recovery question is open and after it is closed
 * without an answer. Autosave, saving and leaving can't replace or delete it until the rider recovers it, discards it
 * or edits the workout.
 */
export class DraftSlot {
  private kept = false

  constructor(
    private readonly owner: string,
    private readonly key: string,
    private readonly storage = { loadDraft, storeDraft, removeDraft },
  ) {}

  /** An earlier draft is stored that the rider has neither recovered nor discarded. */
  get keepsEarlierDraft() {
    return this.kept
  }

  /** Finds a stored draft that differs from the opened workout, and keeps it until the rider decides. */
  async find(differs: (draft: WorkoutDraft) => boolean) {
    const draft = await this.storage.loadDraft(this.owner, this.key)
    if (!draft || !differs(draft)) return null
    this.kept = true
    return draft
  }

  /** The rider continues with the earlier draft, so it follows the editor again. */
  recovered() {
    this.kept = false
  }

  /** The rider changed the workout, so their new work takes the draft's place. */
  edited() {
    this.kept = false
  }

  /** The rider asked to delete the earlier draft. */
  async discard() {
    await this.storage.removeDraft(this.owner, this.key)
    this.kept = false
  }

  async store(
    document: WorkoutDocument,
    baseRevision: number,
    importFileHash?: string,
    trainingFocus?: WorkoutFocus | null,
  ) {
    if (this.kept) return
    await this.storage.storeDraft(this.owner, this.key, document, baseRevision, importFileHash, trainingFocus)
  }

  /** The editor's work is saved or given up, so its draft is no longer needed. */
  async clear() {
    if (this.kept) return
    await this.storage.removeDraft(this.owner, this.key)
  }
}

import { Button } from '../../components/Button'
import { Dialog } from '../../components/Dialog'

/** Closing it decides nothing: only Discard draft deletes the draft. */
export function RecoverDraftDialog({
  updatedAtUtc,
  serverChanged,
  onClose,
  onDiscard,
  onRecover,
}: {
  updatedAtUtc: string
  serverChanged: boolean
  onClose: () => void
  onDiscard: () => void
  onRecover: () => void
}) {
  return (
    <Dialog title="Recover unsaved draft?" size="small" onClose={onClose}>
      <p>
        A draft from {new Date(updatedAtUtc).toLocaleString()} is available for
        this account.
      </p>
      {serverChanged && (
        <p className="studio-error">
          The server item has changed since this draft. Recovery keeps its
          original revision to prevent overwriting newer work. You can Save as a
          new item.
        </p>
      )}
      <div className="button-row">
        <Button variant="danger" onClick={onDiscard}>
          Discard draft
        </Button>
        <Button variant="primary" onClick={onRecover}>
          Recover draft
        </Button>
      </div>
    </Dialog>
  )
}

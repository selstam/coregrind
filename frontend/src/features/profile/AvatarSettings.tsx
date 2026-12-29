import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { AccountAvatar } from '../account/AccountAvatar'
import {
  accountAvatarPath,
  accountInitials,
} from '../account/avatarPresentation'
import {
  useAccountAvatar,
  useSaveAccountAvatar,
} from '../account/useAccountAvatar'
import { useProfile } from './ProfileProvider'
import {
  avatarFrame,
  avatarSide,
  drawAvatar,
  initialAvatarView,
  prepareAvatarCrop,
  type AvatarCrop,
} from './avatarCrop'
import { riderName } from './profileDraft'
import { Button } from '../../components/Button'

const maximumImageBytes = 15 * 1024 * 1024
const maximumImagePixels = 25_000_000
const panKeys = {
  ArrowLeft: [-0.05, 0],
  ArrowRight: [0.05, 0],
  ArrowUp: [0, -0.05],
  ArrowDown: [0, 0.05],
} as const

export function AvatarSettings() {
  const { profile } = useProfile()
  const avatar = useAccountAvatar()
  const save = useSaveAccountAvatar()
  const imagePath = accountAvatarPath(avatar.data?.avatarUrl)
  return (
    <AvatarEditor
      name={riderName(profile.values)}
      imagePath={imagePath}
      busy={save.isPending}
      onSave={async (crop) => {
        await save.mutateAsync(crop.pixels)
        return 'Profile photo saved.'
      }}
      onRemove={async () => {
        await save.mutateAsync(null)
        return 'Profile photo removed. Your initials are now shown.'
      }}
      loadError={avatar.error?.message}
      onRetryLoad={() => void avatar.refetch()}
    />
  )
}

export function AvatarEditor({
  name,
  imagePath,
  busy = false,
  onSave,
  onRemove,
  loadError,
  onRetryLoad,
}: {
  name: string
  imagePath?: string
  busy?: boolean
  onSave: (crop: AvatarCrop) => string | Promise<string>
  onRemove: () => string | Promise<string>
  loadError?: string
  onRetryLoad?: () => void
}) {
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const chooser = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (notice && !busy) chooser.current?.focus()
  }, [notice, busy])

  function finish(message: string) {
    setFile(undefined)
    setNotice(message)
    if (!message) chooser.current?.focus()
  }

  async function apply(change: () => string | Promise<string>) {
    setNotice('')
    setError('')
    try {
      finish(await change())
    } catch (failure) {
      setError((failure as Error).message)
    }
  }

  return (
    <div className="avatar-settings" role="group" aria-label="Profile photo">
      <div className="avatar-settings__current">
        <AccountAvatar
          key={imagePath}
          imagePath={imagePath}
          initials={accountInitials(name)}
        />
        <div>
          <div className="avatar-settings__actions">
            <Button
              ref={chooser}
              variant="secondary"
              type="button"
              aria-describedby="avatar-file-hint"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {imagePath || file ? 'Change photo' : 'Choose photo'}
            </Button>
            {imagePath && !file && (
              <Button
                variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => void apply(onRemove)}
              >
                {busy ? 'Removing…' : 'Remove photo'}
              </Button>
            )}
          </div>
          <input
            ref={input}
            id="avatar-file"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            disabled={busy}
            onChange={(event) => {
              const next = event.target.files?.[0]
              event.target.value = ''
              if (!next) return
              setNotice('')
              setError('')
              if (
                !['image/jpeg', 'image/png', 'image/webp'].includes(next.type)
              ) {
                setError('Choose a JPG, PNG, or WebP image.')
                return
              }
              if (next.size === 0 || next.size > maximumImageBytes) {
                setError('Choose an image between 1 byte and 15 MB.')
                return
              }
              setFile(next)
            }}
          />
          <p className="field-description" id="avatar-file-hint">
            JPG, PNG, or WebP. Up to 15 MB.
          </p>
        </div>
      </div>
      {file && (
        <AvatarCropPreview
          file={file}
          busy={busy}
          onCancel={() => {
            setError('')
            finish('')
          }}
          onSave={(crop) => void apply(() => onSave(crop))}
        />
      )}
      {(error || loadError) && (
        <p className="profile-error" role="alert">
          {error || loadError}
        </p>
      )}
      {loadError && onRetryLoad && (
        <Button
          variant="secondary"
          type="button"
          onClick={onRetryLoad}
        >
          Retry loading photo
        </Button>
      )}
      <p className="profile-notice" role="status">
        {notice}
      </p>
    </div>
  )
}

function AvatarCropPreview({
  file,
  busy,
  onCancel,
  onSave,
}: {
  file: File
  busy: boolean
  onCancel: () => void
  onSave: (crop: AvatarCrop) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const [image, setImage] = useState<ImageBitmap>()
  const [view, setView] = useState(initialAvatarView)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let bitmap: ImageBitmap | undefined
    setImage(undefined)
    setError('')
    setView(initialAvatarView)
    async function load() {
      try {
        bitmap = await createImageBitmap(file)
        if (!active) {
          bitmap.close()
          return
        }
        if (bitmap.width * bitmap.height > maximumImagePixels)
          throw new Error('Choose an image with at most 25 megapixels.')
        setImage(bitmap)
      } catch (failure) {
        if (active)
          setError(
            bitmap && failure instanceof Error
              ? failure.message
              : 'This image could not be opened.',
          )
      }
    }
    void load()
    return () => {
      active = false
      bitmap?.close()
    }
  }, [file])

  useEffect(() => {
    if (canvas.current && image) {
      try {
        drawAvatar(canvas.current, image, view)
      } catch {
        setError('The avatar preview is unavailable in this browser.')
      }
    }
  }, [image, view])

  function move(x: number, y: number) {
    if (!image || busy) return
    setView((previous) => {
      const frame = avatarFrame(image.width, image.height, {
        ...previous,
        x: previous.x + x,
        y: previous.y + y,
      })
      return { zoom: previous.zoom, x: frame.x, y: frame.y }
    })
  }

  function movePointer(event: PointerEvent<HTMLCanvasElement>) {
    if (drag.current?.id !== event.pointerId) return
    const side = event.currentTarget.getBoundingClientRect().width
    move(
      (event.clientX - drag.current.x) / side,
      (event.clientY - drag.current.y) / side,
    )
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
  }

  return (
    <div className="avatar-crop" aria-busy={busy || (!image && !error)}>
      {image && (
        <>
          <p className="field-description" id="avatar-crop-hint">
            Drag the photo or use the arrow keys to position it.
          </p>
          <canvas
            className="avatar-crop__preview"
            ref={canvas}
            width={avatarSide}
            height={avatarSide}
            tabIndex={0}
            aria-label="Profile photo crop preview"
            aria-describedby="avatar-crop-hint"
            onPointerDown={(event) => {
              if (busy || !event.isPrimary || event.button !== 0) return
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
              }
            }}
            onPointerMove={movePointer}
            onLostPointerCapture={() => {
              drag.current = null
            }}
            onKeyDown={(event) => {
              const delta = panKeys[event.key as keyof typeof panKeys]
              if (!Array.isArray(delta)) return
              event.preventDefault()
              move(delta[0], delta[1])
            }}
          />
          <label htmlFor="avatar-crop-zoom">Zoom</label>
          <input
            id="avatar-crop-zoom"
            type="range"
            min="1"
            max="4"
            step="0.05"
            value={view.zoom}
            disabled={busy}
            aria-valuetext={`${Math.round(view.zoom * 100)}%`}
            onChange={(event) => {
              const zoom = event.currentTarget.valueAsNumber
              setView((previous) => {
                const frame = avatarFrame(image.width, image.height, {
                  ...previous,
                  zoom,
                })
                return { zoom, x: frame.x, y: frame.y }
              })
            }}
          />
        </>
      )}
      {!image && !error && <p role="status">Opening photo…</p>}
      {error && (
        <p className="profile-error" role="alert">
          {error}
        </p>
      )}
      <div className="button-row profile-save">
        <Button
          variant="secondary"
          type="button"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          type="button"
          disabled={!image || !!error || busy}
          onClick={() => {
            if (!image) return
            try {
              onSave(prepareAvatarCrop(image, view))
            } catch {
              setError('Could not prepare this avatar. Choose the image again.')
            }
          }}
        >
          {busy ? 'Saving…' : 'Save photo'}
        </Button>
      </div>
    </div>
  )
}

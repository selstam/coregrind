import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useProfile } from '../profile/ProfileProvider'
import { riderName } from '../profile/profileDraft'
import { defaultSettingsPath } from '../settings/sections'
import { AccountAvatar } from './AccountAvatar'
import { useAccountAvatar } from './useAccountAvatar'
import { useSession } from './SessionProvider'
import { useSignOut } from './useSignOut'
import { accountAvatarPath, accountInitials } from './avatarPresentation'

export function AccountMenu() {
  const { session } = useSession()
  const { profile } = useProfile()
  const logout = useSignOut()
  const location = useLocation()
  const savedName = riderName(profile.values)
  const name = savedName || 'Account'
  const initials = accountInitials(savedName)
  const imagePath = accountAvatarPath(useAccountAvatar().data?.avatarUrl)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  useEffect(() => {
    setOpen(false)
  }, [location.pathname])
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  return (
    <div
      className="account-menu"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }}
    >
      <button
        className="account-menu__trigger"
        ref={trigger}
        type="button"
        aria-label={`Account menu for ${name}`}
        aria-expanded={open}
        aria-controls={panelId}
        title={name}
        onClick={() => setOpen(!open)}
      >
        <AccountAvatar
          key={imagePath}
          initials={initials}
          imagePath={imagePath}
        />
        <span className="account-menu__name">{name}</span>
        <svg
          className="account-menu__chevron"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m3.5 6 4.5 4.5L12.5 6" />
        </svg>
      </button>
      {open && (
        <section
          className="account-menu__panel"
          id={panelId}
          aria-label="Your account"
          aria-busy={logout.isPending}
        >
          <div className="account-menu__identity">
            <AccountAvatar
              key={imagePath}
              initials={initials}
              imagePath={imagePath}
            />
            <div className="account-menu__details">
              <p className="account-menu__full-name">{name}</p>
              <p className="account-menu__email">{session?.email}</p>
            </div>
          </div>
          {location.pathname !== '/onboarding' ? (
            <Link
              className="account-menu__action"
              to={defaultSettingsPath}
              onClick={() => setOpen(false)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d="m9.5 4 .7-2h3.6l.7 2 2 .9 2-.9 2.5 2.5-.9 2 .9 2 2 .7v3.6l-2 .7-.9 2 .9 2-2.5 2.5-2-.9-2 .9-.7 2h-3.6l-.7-2-2-.9-2 .9L3 19.5l.9-2-.9-2-2-.7v-3.6l2-.7.9-2-.9-2L5.5 4l2 .9z"
                  transform="translate(1.2 .3) scale(.9)"
                />
                <circle cx="12" cy="12" r="3.25" />
              </svg>
              Settings
            </Link>
          ) : (
            <p className="account-menu__caption">
              Finish setup to access Settings.
            </p>
          )}
          <button
            className="account-menu__action"
            type="button"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M10 3H5a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h5m5-14 5 5-5 5m-6-5h11" />
            </svg>
            {logout.isPending ? 'Signing out…' : 'Sign out'}
          </button>
          {logout.error && (
            <p className="account-menu__error" role="alert">
              {logout.error.message}
            </p>
          )}
        </section>
      )}
    </div>
  )
}

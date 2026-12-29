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
import { ChevronDown, LogOut, Settings } from 'lucide-react'
import { Icon } from '../../components/Icon'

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
        <Icon
          icon={ChevronDown}
          size="small"
          className="expand-icon account-menu__chevron"
        />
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
              <Icon icon={Settings} />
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
            <Icon icon={LogOut} />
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

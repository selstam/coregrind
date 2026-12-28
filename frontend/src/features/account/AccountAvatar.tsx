import { useState } from 'react'

export function AccountAvatar({
  initials,
  imagePath,
}: {
  initials: string
  imagePath?: string
}) {
  const [failed, setFailed] = useState(false)

  return (
    <span className="account-avatar" aria-hidden="true">
      {imagePath && !failed ? (
        <img src={imagePath} alt="" onError={() => setFailed(true)} />
      ) : initials ? (
        initials
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        >
          <circle cx="12" cy="8" r="3.5" />
          <path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2" />
        </svg>
      )}
    </span>
  )
}

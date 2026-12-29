import { useState } from 'react'
import { UserRound } from 'lucide-react'
import { Icon } from '../../components/Icon'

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
        <Icon icon={UserRound} />
      )}
    </span>
  )
}

import { useEffect } from 'react'
import { useInstanceName } from '../features/account/instanceName'

let titleOverride: string | null = null

export function setDocumentTitleOverride(title: string | null) {
  titleOverride = title
  document.title = title ?? currentInstanceTitle
}

let currentInstanceTitle = 'CoreGrind — Earn every watt'

export function InstanceTitle() {
  const { data: name } = useInstanceName()

  useEffect(() => {
    currentInstanceTitle = name ? `CoreGrind: ${name}` : 'CoreGrind — Earn every watt'
    document.title = titleOverride ?? currentInstanceTitle
  }, [name])

  return null
}

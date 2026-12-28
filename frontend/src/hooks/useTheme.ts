import { useSyncExternalStore } from 'react'
import { themeStore } from '../app/theme/bootstrap'

export function useTheme() {
  return useSyncExternalStore(themeStore.subscribe, themeStore.getSnapshot)
}

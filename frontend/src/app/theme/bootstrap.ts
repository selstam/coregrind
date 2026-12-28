import { createThemeStore } from './themeStore'

export const themeStore = createThemeStore(
  typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : undefined,
)

function applyTheme() {
  const theme = themeStore.getSnapshot()
  const root = document.documentElement
  for (const [name, value] of Object.entries(theme.tokens)) {
    root.style.setProperty(`--cg-${name}`, value)
  }
  root.dataset.theme = theme.family
  root.dataset.mode = theme.mode
  root.style.colorScheme = theme.mode
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme.tokens['surface-background'])
}

// The head module runs before the React application renders.
applyTheme()
const unsubscribe = themeStore.subscribe(applyTheme)

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribe()
    themeStore.dispose()
  })
}

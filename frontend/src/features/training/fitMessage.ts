import { useLayoutEffect, type RefObject } from 'react'

/** Messages never use smaller text than this. */
export const minimumMessagePixels = 12
const stepPercent = 5
const screenMargin = 8
/** With less of the stage than this on the screen, the whole stage is used. */
const minimumVisiblePixels = 48

/**
 * Height for a message. A short window shows only the top of the stage until
 * the rider scrolls, so the message uses the part that is on the screen.
 */
export function messageHeight(
  area: { top: number; height: number },
  windowHeight: number,
) {
  const visible = windowHeight - screenMargin - area.top
  return visible >= minimumVisiblePixels
    ? Math.min(area.height, visible)
    : area.height
}

/** Text sizes to try, as percentages of the chosen size, largest first. */
export function messageFitSteps(chosenPixels: number): number[] {
  const minimum = Math.min(100, (minimumMessagePixels / chosenPixels) * 100)
  const steps: number[] = []
  for (let percent = 100; percent > minimum; percent -= stepPercent)
    steps.push(percent)
  return [...steps, minimum]
}

/**
 * Keep a message inside its area: first smaller text, then less padding, and
 * only for text that still does not fit, fewer lines ending in an ellipsis.
 */
export function fitMessage(message: HTMLElement) {
  const area = message.parentElement!
  if (area.clientHeight === 0) return
  const height = messageHeight(
    { top: area.getBoundingClientRect().top, height: area.clientHeight },
    window.innerHeight,
  )
  message.style.maxHeight = `${height}px`
  const fits = () => message.scrollHeight <= message.clientHeight + 1
  delete message.dataset.tight
  message.style.removeProperty('--cg-message-lines')
  const steps = messageFitSteps(parseFloat(getComputedStyle(area).fontSize))
  for (const percent of steps) {
    message.style.setProperty('--cg-message-fit', `${percent}%`)
    if (fits()) return
  }
  message.dataset.tight = 'padding'
  if (fits()) return
  message.dataset.tight = 'lines'
  let lines = Math.max(1, Math.floor(height / minimumMessagePixels))
  do message.style.setProperty('--cg-message-lines', String(lines))
  while (!fits() && --lines > 0)
}

/** Fit after every content change, and whenever the area changes size. */
export function useFittedMessage(
  message: RefObject<HTMLElement | null>,
  content: string,
) {
  useLayoutEffect(() => {
    const element = message.current
    if (!element) return
    const fit = () => fitMessage(element)
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element.parentElement!)
    window.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [message, content])
}

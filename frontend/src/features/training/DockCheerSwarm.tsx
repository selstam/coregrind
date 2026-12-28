import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type RefObject,
} from 'react'

// Each hand starts near the dock and fans out to a different part of the viewport.
const paths = [
  { start: 42, end: 9, height: 13 },
  { start: 60, end: 88, height: 19 },
  { start: 48, end: 32, height: 9 },
  { start: 52, end: 68, height: 10 },
  { start: 28, end: 16, height: 42 },
  { start: 71, end: 91, height: 45 },
  { start: 37, end: 23, height: 26 },
  { start: 62, end: 79, height: 31 },
  { start: 50, end: 49, height: 18 },
  { start: 27, end: 8, height: 64 },
  { start: 69, end: 85, height: 63 },
  { start: 45, end: 39, height: 33 },
  { start: 58, end: 59, height: 26 },
  { start: 33, end: 19, height: 53 },
  { start: 65, end: 74, height: 48 },
  { start: 42, end: 29, height: 47 },
  { start: 60, end: 64, height: 35 },
  { start: 24, end: 11, height: 76 },
  { start: 74, end: 89, height: 72 },
  { start: 51, end: 51, height: 37 },
]

export function DockCheerSwarm({
  dock,
  count,
}: {
  dock: RefObject<HTMLElement | null>
  count: number
}) {
  const overlay = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const bottom = dock.current?.getBoundingClientRect().bottom
    if (bottom === undefined) return
    const launchY = Math.max(0, Math.min(bottom, window.innerHeight))
    overlay.current?.style.setProperty('--launch-y', `${launchY}px`)
  }, [dock])

  return (
    <div ref={overlay} className="training-cheer-swarm" aria-hidden="true">
      {paths.map(({ start, end, height }, index) => (
        <span
          key={index}
          className="training-cheer-swarm__hand"
          style={
            {
              '--start-x': `${start}vw`,
              '--drift-x': `${end - start}vw`,
              '--end-y': `${height}dvh`,
              '--launch-delay': `${index * 22}ms`,
              '--hand-size': `${10 + (index % 5)}vmin`,
              '--tilt': `${end < start ? -24 : 24}deg`,
            } as CSSProperties
          }
        >
          👏
        </span>
      ))}
      <span className="training-cheer-swarm__count" hidden={count < 2}>
        +{count.toLocaleString()}
      </span>
    </div>
  )
}

import exportLogo from '../../assets/brand/coregrind-logo-industrial-plain.png?inline'
import { themeFamilies } from '../../app/theme/themes'

/** The exported image's width in pixels, whatever the screen width. */
export const activityChartImageWidth = 1440
const width = activityChartImageWidth
const titleLineHeight = 42
const footerHeight = 86
const imageInset = 28
/** Width of each graph drawn into the image. */
export const activityChartPlotWidth = width - 2 * imageInset
const captionHeight = 44
const rowGap = 16
const font = 'system-ui, sans-serif'
const titleFont = `700 34px ${font}`
const titleMaxWidth = width - 2 * imageInset
const titleWords = new Intl.Segmenter(undefined, { granularity: 'word' })

function activityTitleLines(ctx: CanvasRenderingContext2D, name: string) {
  const lines: string[] = []
  ctx.font = titleFont
  let line = ''
  for (const { segment } of titleWords.segment(name.trim())) {
    const next = line + segment
    if (line && ctx.measureText(next.trimEnd()).width > titleMaxWidth) {
      lines.push(line.trimEnd())
      line = segment.trimStart()
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines
}

async function loadSvg(svg: string) {
  const url = URL.createObjectURL(
    new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
  )
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Downloads a ride's graphs as one PNG: the ride name, each graph's caption and legend from the page, the graphs
 * themselves (rendered by ECharts as SVG for the whole ride, axes included) and the CoreGrind logo.
 * <c>plots</c> holds one rendered graph per <c>figure.ride-chart</c> in <c>charts</c>, in the same order.
 */
export async function downloadActivityCharts(
  charts: HTMLElement,
  activity: { id: string; name: string },
  sourceLabel: string | null,
  plots: readonly { svg: string; height: number }[],
) {
  const figures = [...charts.querySelectorAll('figure.ride-chart')]
  if (!figures.length || figures.length !== plots.length)
    throw new Error('No charts available.')
  const theme = getComputedStyle(charts)
  const primary = theme.getPropertyValue('--cg-text-primary').trim()
  const secondary = theme.getPropertyValue('--cg-text-secondary').trim()
  const canvas = document.createElement('canvas')
  canvas.width = width
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Image export unavailable.')
  const titleLines = activityTitleLines(ctx, activity.name)
  const chartTop = titleLines.length
    ? 24 + titleLines.length * titleLineHeight
    : 0
  const rowTops = plots.map(
    (_, index) =>
      chartTop +
      plots
        .slice(0, index)
        .reduce((sum, plot) => sum + captionHeight + plot.height + rowGap, 0),
  )
  const footerTop =
    chartTop +
    plots.reduce((sum, plot) => sum + captionHeight + plot.height + rowGap, 0) +
    12
  canvas.height = footerTop + footerHeight
  ctx.fillStyle = theme.getPropertyValue('--cg-surface-panel').trim()
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.fillStyle = primary
  ctx.font = titleFont
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  titleLines.forEach((line, index) =>
    ctx.fillText(
      line,
      imageInset,
      12 + (index + 0.5) * titleLineHeight,
      titleMaxWidth,
    ),
  )

  const logo = new Image()
  logo.src = exportLogo
  const [images] = await Promise.all([
    Promise.all(plots.map(({ svg }) => loadSvg(svg))),
    logo.decode(),
  ])
  for (const [index, figure] of figures.entries()) {
    const top = rowTops[index]
    ctx.drawImage(
      images[index],
      imageInset,
      top + captionHeight,
      activityChartPlotWidth,
      plots[index].height,
    )
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    let legendX = imageInset
    const title = figure.querySelector('figcaption > strong')?.textContent
    if (title) {
      ctx.font = `700 24px ${font}`
      ctx.fillStyle = primary
      ctx.fillText(title, legendX, top + 33)
      legendX += ctx.measureText(title).width + 26
    }
    ctx.font = `17px ${font}`
    for (const item of figure.querySelectorAll(
      '.training-profile__legend span',
    )) {
      const text = item.textContent ?? ''
      const markerY = top + 26
      if (item.classList.contains('activity-chart__target')) {
        ctx.fillStyle = theme.getPropertyValue('--cg-zone-2').trim()
        ctx.fillRect(legendX, markerY - 5, 11, 10)
        ctx.fillStyle = theme.getPropertyValue('--cg-zone-4').trim()
        ctx.fillRect(legendX + 11, markerY - 5, 11, 10)
      } else {
        ctx.fillStyle = getComputedStyle(item, '::before').borderTopColor
        ctx.fillRect(legendX, markerY - 1, 22, 3)
      }
      ctx.fillStyle = primary
      ctx.fillText(text, legendX + 30, top + 33)
      legendX += ctx.measureText(text).width + 52
    }
  }
  const footerCenter = footerTop + footerHeight / 2
  const logoWidth = 210
  const logoHeight = logoWidth * (logo.naturalHeight / logo.naturalWidth)
  const badgePadding = 8
  const logoX = (width - logoWidth) / 2
  const logoY = footerCenter - logoHeight / 2
  ctx.fillStyle = themeFamilies.industrial.variants.dark['surface-panel']
  ctx.beginPath()
  ctx.roundRect(
    logoX - badgePadding,
    logoY - badgePadding,
    logoWidth + 2 * badgePadding,
    logoHeight + 2 * badgePadding,
    8,
  )
  ctx.fill()
  ctx.drawImage(logo, logoX, logoY, logoWidth, logoHeight)

  if (sourceLabel) {
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = `15px ${font}`
    ctx.fillStyle = secondary
    ctx.fillText(sourceLabel, imageInset, footerCenter)
  }

  const png = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png'),
  )
  if (!png) throw new Error('Image export unavailable.')
  const url = URL.createObjectURL(png)
  const link = document.createElement('a')
  link.href = url
  link.download = `coregrind-activity-${activity.id}-charts.png`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

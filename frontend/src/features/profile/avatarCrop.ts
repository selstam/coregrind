export const avatarSide = 256
export const initialAvatarView = { zoom: 1, x: 0, y: 0 }

type AvatarView = typeof initialAvatarView

export function avatarFrame(width: number, height: number, view: AvatarView) {
  const scale = view.zoom / Math.min(width, height)
  const frameWidth = width * scale
  const frameHeight = height * scale
  const xLimit = (frameWidth - 1) / 2
  const yLimit = (frameHeight - 1) / 2
  return {
    width: frameWidth,
    height: frameHeight,
    x: Math.max(-xLimit, Math.min(xLimit, view.x)),
    y: Math.max(-yLimit, Math.min(yLimit, view.y)),
  }
}

export function drawAvatar(
  canvas: HTMLCanvasElement,
  image: ImageBitmap,
  view: AvatarView,
) {
  const context = canvas.getContext('2d')
  if (!context)
    throw new Error('The avatar preview is unavailable in this browser.')
  const { width, height, x, y } = avatarFrame(image.width, image.height, view)
  context.clearRect(0, 0, avatarSide, avatarSide)
  context.drawImage(
    image,
    ((1 - width) / 2 + x) * avatarSide,
    ((1 - height) / 2 + y) * avatarSide,
    width * avatarSide,
    height * avatarSide,
  )
  return context
}

export interface AvatarCrop {
  pixels: Blob
  preview: string
}

export function prepareAvatarCrop(image: ImageBitmap, view: AvatarView): AvatarCrop {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = avatarSide
  const context = drawAvatar(canvas, image, view)
  const { data } = context.getImageData(0, 0, avatarSide, avatarSide)
  return {
    pixels: new Blob([data], { type: 'application/octet-stream' }),
    preview: canvas.toDataURL(),
  }
}

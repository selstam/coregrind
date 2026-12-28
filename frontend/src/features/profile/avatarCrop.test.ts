import { describe, expect, it } from 'vitest'
import { avatarFrame, initialAvatarView } from './avatarCrop'

describe('avatar crop frame', () => {
  it('fills the frame while preserving the original aspect ratio', () => {
    expect(avatarFrame(1200, 600, initialAvatarView)).toEqual({
      width: 2,
      height: 1,
      x: 0,
      y: 0,
    })
    expect(avatarFrame(600, 1200, initialAvatarView)).toEqual({
      width: 1,
      height: 2,
      x: 0,
      y: 0,
    })
  })

  it('lets a zoomed image pan in both directions without showing empty space', () => {
    expect(avatarFrame(640, 640, { zoom: 2, x: -0.75, y: 0.25 })).toEqual({
      width: 2,
      height: 2,
      x: -0.5,
      y: 0.25,
    })
  })

  it('clamps earlier pan offsets when zooming back out', () => {
    expect(avatarFrame(400, 800, { zoom: 1, x: 0.8, y: -1 })).toEqual({
      width: 1,
      height: 2,
      x: 0,
      y: -0.5,
    })
  })
})

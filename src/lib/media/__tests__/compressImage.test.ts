import { describe, it, expect } from 'vitest'
import {
  shouldCompressImage,
  computeTargetDimensions,
  replaceFileExtensionWithJpg,
} from '../compressImage'

describe('compressImage helpers', () => {
  it('respects opt-in flag and skips animated/vector/non-image formats', () => {
    expect(shouldCompressImage('image/jpeg', false)).toBe(false)
    expect(shouldCompressImage('image/jpeg', true)).toBe(true)
    expect(shouldCompressImage('IMAGE/PNG', true)).toBe(true)
    expect(shouldCompressImage('image/webp', true)).toBe(true)
    expect(shouldCompressImage('image/heic', true)).toBe(true)
    expect(shouldCompressImage('image/gif', true)).toBe(false)
    expect(shouldCompressImage('image/svg+xml', true)).toBe(false)
    expect(shouldCompressImage('video/mp4', true)).toBe(false)
    expect(shouldCompressImage('application/pdf', true)).toBe(false)
  })

  it('scales down only when longest edge exceeds maxDim', () => {
    expect(computeTargetDimensions(4000, 3000, 1920)).toEqual({
      width: 1920,
      height: 1440,
      resized: true,
    })
    expect(computeTargetDimensions(3000, 4000, 1920)).toEqual({
      width: 1440,
      height: 1920,
      resized: true,
    })
    expect(computeTargetDimensions(1200, 900, 1920)).toEqual({
      width: 1200,
      height: 900,
      resized: false,
    })
    expect(computeTargetDimensions(1920, 1080, 1920)).toEqual({
      width: 1920,
      height: 1080,
      resized: false,
    })
  })

  it('normalizes output filename extension to .jpg', () => {
    expect(replaceFileExtensionWithJpg('IMG_001.HEIC')).toBe('IMG_001.jpg')
    expect(replaceFileExtensionWithJpg('shot.png')).toBe('shot.jpg')
    expect(replaceFileExtensionWithJpg('noext')).toBe('noext.jpg')
    expect(replaceFileExtensionWithJpg('')).toBe('photo.jpg')
  })
})

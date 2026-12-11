import { describe, expect, it } from 'vitest'
import { findEventLogoBounds } from '../src/features/events/fitEventLogo'

type Pixel = [red: number, green: number, blue: number, alpha: number]

function makeImage(width: number, height: number, background: Pixel) {
  const data = new Uint8ClampedArray(width * height * 4)
  function draw(left: number, top: number, right: number, bottom: number, color: Pixel) {
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        data.set(color, (y * width + x) * 4)
      }
    }
  }
  draw(0, 0, width, height, background)
  return { data, width, height, draw }
}

const transparent: Pixel = [0, 0, 0, 0]
const paper: Pixel = [248, 245, 240, 255]
const ink: Pixel = [114, 10, 40, 255]

describe('event logo artwork bounds', () => {
  it('finds small artwork inside a much larger transparent PNG', () => {
    const image = makeImage(80, 70, transparent)
    image.draw(30, 25, 48, 42, ink)
    expect(findEventLogoBounds(image)).toEqual({ left: 30, top: 25, right: 48, bottom: 42 })
  })

  it('trims a matching light background while preserving separate artwork and text', () => {
    const image = makeImage(80, 70, paper)
    image.draw(25, 15, 48, 32, ink)
    image.draw(12, 42, 62, 46, ink)
    expect(findEventLogoBounds(image)).toEqual({ left: 12, top: 15, right: 62, bottom: 46 })
  })

  it('trims a light background surrounded by transparent margins', () => {
    const image = makeImage(80, 70, transparent)
    image.draw(4, 8, 74, 62, paper)
    image.draw(25, 15, 48, 32, ink)
    expect(findEventLogoBounds(image)).toEqual({ left: 25, top: 15, right: 48, bottom: 32 })
  })

  it('keeps a solid brand-color background and a white mark on transparency', () => {
    const solid = makeImage(80, 70, ink)
    solid.draw(25, 15, 48, 32, paper)
    expect(findEventLogoBounds(solid)).toEqual({ left: 0, top: 0, right: 80, bottom: 70 })

    const lightLogo = makeImage(80, 70, transparent)
    lightLogo.draw(25, 15, 48, 32, paper)
    expect(findEventLogoBounds(lightLogo)).toEqual({ left: 25, top: 15, right: 48, bottom: 32 })
  })
})

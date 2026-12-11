type LogoPixels = Pick<ImageData, 'data' | 'width' | 'height'>
type BackgroundColor = readonly [red: number, green: number, blue: number]

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

const MAX_SAMPLE_DIMENSION = 768
const MAX_DISPLAY_DIMENSION = 1600
const BACKGROUND_TOLERANCE = 8

function matchesBackground(data: Uint8ClampedArray, offset: number, color: BackgroundColor): boolean {
  return data[offset + 3] >= 250 &&
    Math.abs(data[offset] - color[0]) <= BACKGROUND_TOLERANCE &&
    Math.abs(data[offset + 1] - color[1]) <= BACKGROUND_TOLERANCE &&
    Math.abs(data[offset + 2] - color[2]) <= BACKGROUND_TOLERANCE
}

function findBounds({ data, width }: LogoPixels, area: Bounds, background?: BackgroundColor): Bounds | null {
  let left = area.right
  let top = area.bottom
  let right = area.left
  let bottom = area.top

  for (let y = area.top; y < area.bottom; y++) {
    for (let x = area.left; x < area.right; x++) {
      const offset = (y * width + x) * 4
      if (data[offset + 3] < 8 || (background && matchesBackground(data, offset, background))) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
    }
  }

  return left < right && top < bottom ? { left, top, right, bottom } : null
}

function getLightBackground({ data, width }: LogoPixels, { left, top, right, bottom }: Bounds): BackgroundColor | undefined {
  const corners = [
    (top * width + left) * 4,
    (top * width + right - 1) * 4,
    ((bottom - 1) * width + left) * 4,
    ((bottom - 1) * width + right - 1) * 4,
  ]
  const [offset] = corners
  const color: BackgroundColor = [data[offset], data[offset + 1], data[offset + 2]]
  const lightest = Math.max(...color)
  const darkest = Math.min(...color)
  // Limit opaque trimming to a near-white canvas with matching corners.
  if (darkest >= 230 && lightest - darkest <= 18 && corners.every((corner) => matchesBackground(data, corner, color))) {
    return color
  }
}

export function findEventLogoBounds(pixels: LogoPixels): Bounds | null {
  const { width, height } = pixels
  const opaque = findBounds(pixels, { left: 0, top: 0, right: width, bottom: height })
  if (!opaque) return null

  const background = getLightBackground(pixels, opaque)
  return background ? findBounds(pixels, opaque, background) ?? opaque : opaque
}

/** Fit the artwork in the scanner panel by trimming blank PNG margins at display time. */
export async function fitEventLogo(src: string): Promise<string> {
  try {
    const image = new Image()
    image.src = src
    await image.decode()

    const width = image.naturalWidth
    const height = image.naturalHeight
    const sampleScale = Math.min(1, MAX_SAMPLE_DIMENSION / Math.max(width, height))
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) return src

    canvas.width = Math.max(1, Math.round(width * sampleScale))
    canvas.height = Math.max(1, Math.round(height * sampleScale))
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const bounds = findEventLogoBounds(context.getImageData(0, 0, canvas.width, canvas.height))
    if (!bounds) return src

    const scaleX = width / canvas.width
    const scaleY = height / canvas.height
    // Keep one sample pixel around the artwork to protect antialiased edges.
    const left = Math.max(0, Math.floor((bounds.left - 1) * scaleX))
    const top = Math.max(0, Math.floor((bounds.top - 1) * scaleY))
    const right = Math.min(width, Math.ceil((bounds.right + 1) * scaleX))
    const bottom = Math.min(height, Math.ceil((bounds.bottom + 1) * scaleY))
    const cropWidth = right - left
    const cropHeight = bottom - top
    if (cropWidth === width && cropHeight === height) return src

    const displayScale = Math.min(1, MAX_DISPLAY_DIMENSION / Math.max(cropWidth, cropHeight))
    canvas.width = Math.max(1, Math.round(cropWidth * displayScale))
    canvas.height = Math.max(1, Math.round(cropHeight * displayScale))
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, left, top, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } catch {
    return src
  }
}

import { hashOfFile, type Image, jpeg, storedSize } from './lib/pictures'

export type Prepared = Pick<Image, 'hash' | 'width' | 'height'> & { data: Blob }

const QUALITY = 0.82

/**
 * Makes a small copy of a picture to keep. Drawing it again also leaves out whatever else
 * the file held, such as where a photo was taken.
 */
export async function preparePicture(file: Blob): Promise<Prepared> {
  const url = URL.createObjectURL(file)
  try {
    const source = new Image()
    source.src = url
    await source.decode().catch(() => {
      throw new Error("Dogear can't open this picture. Try a JPEG, PNG or WebP.")
    })
    const { width, height } = storedSize({
      width: source.naturalWidth || 1,
      height: source.naturalHeight || 1,
    })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error("This device can't prepare the picture.")
    // JPEG has no transparency, which would turn black.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(source, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((done) => {
      canvas.toBlob(done, 'image/jpeg', QUALITY)
    })
    if (!blob) throw new Error("This device can't prepare the picture.")
    const data = new Uint8Array(await blob.arrayBuffer())
    return { hash: await hashOfFile(data), width, height, data: jpeg(data) }
  } finally {
    URL.revokeObjectURL(url)
  }
}

import { useEffect, useState } from 'react'
import { type Crop, type Image, type Picture, ratioOf } from '../lib/pictures'

/** Shows part of a picture, filling whatever it is placed in. */
export function Cropped({ src, crop }: { src: string | undefined; crop: Crop }) {
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      style={{
        width: `${100 / crop.w}%`,
        height: `${100 / crop.h}%`,
        left: `${(-100 * crop.x) / crop.w}%`,
        top: `${(-100 * crop.y) / crop.h}%`,
      }}
    />
  )
}

export function useFileUrl(data: Blob, hash: string) {
  const [url, setUrl] = useState<string>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: every read gives a new copy, and the hash says if it differs
  useEffect(() => {
    const next = URL.createObjectURL(data)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [hash])
  return url
}

const shaped = (ratio: number) => ({ '--ratio': ratio }) as React.CSSProperties

function Own({ image, data }: { image: Image; data: Blob }) {
  const url = useFileUrl(data, image.hash)
  return (
    <span className="thumb" style={shaped(ratioOf(image))}>
      <Cropped src={url} crop={image.crop} />
    </span>
  )
}

/** A lesson's own picture, or a page with the first letter of its title. */
export function Thumbnail(props: { title: string; lang: string; picture: Picture | undefined }) {
  const { image, data } = props.picture ?? {}
  return (
    <span className="thumb-place" aria-hidden="true">
      {image && data ? (
        <Own image={image} data={data} />
      ) : (
        <span className="thumb thumb-plain fold" lang={props.lang} style={shaped(4 / 3)}>
          {props.title.match(/[\p{L}\p{N}]/u)?.[0]}
        </span>
      )}
    </span>
  )
}

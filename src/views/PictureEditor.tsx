import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState } from 'react'
import { Cropped, useFileUrl } from '../components/Thumbnail'
import { toast, toastError } from '../components/Toast'
import { WithLesson } from '../components/WithLesson'
import { db, type Lesson } from '../db'
import {
  cropOf,
  type Framing,
  framingOf,
  type Image,
  MAX_ZOOM,
  ratioOf,
  SHAPES,
} from '../lib/pictures'
import { type Prepared, preparePicture } from '../pictures'
import { go } from '../router'
import { getSettings, setPicture, updateSettings } from '../store'

/** Chooses the picture of a lesson and the part of it that shows in the library. */
export function PictureEditor({ id }: { id: string }) {
  const saved = useLiveQuery(async () => (await db.pictures.get(id)) ?? null, [id])
  if (saved === undefined) return null
  return (
    <WithLesson id={id}>
      {(lesson) => (
        <Editor key={id} lesson={lesson} image={saved?.image ?? null} data={saved?.data ?? null} />
      )}
    </WithLesson>
  )
}

const middle = (): Framing => ({ shape: getSettings().pictureShape, zoom: 1, x: 0.5, y: 0.5 })

function Editor(props: { lesson: Lesson; image: Image | null; data: Blob | null }) {
  const { lesson, image, data } = props
  // Taken once, so a sync in the background never changes what is being worked on.
  const [picture, setChosen] = useState<Prepared | null>(() => image && data && { ...image, data })
  const [framing, setFraming] = useState<Framing>(() => (image ? framingOf(image) : middle()))
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const open = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      setChosen(await preparePicture(file))
      setFraming(({ shape }) => ({ ...middle(), shape }))
    } catch (error) {
      toastError(error)
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    if (!picture) return
    const { data, hash, width, height } = picture
    const crop = cropOf(picture, framing)
    await setPicture(lesson.id, {
      image: { hash, width, height, shape: framing.shape, crop },
      data,
    })
    await updateSettings({ pictureShape: framing.shape })
    toast('Picture saved')
    go('library')
  }

  const remove = async () => {
    await setPicture(lesson.id, null)
    toast('Picture removed', {
      label: 'Undo',
      run: () => {
        if (image && data) setPicture(lesson.id, { image, data }).catch(toastError)
      },
    })
    go('library')
  }

  return (
    <main className="page narrow">
      <header>
        <h1>Lesson picture</h1>
        <p lang={lesson.lang}>{lesson.title}</p>
      </header>

      {picture && <Frame picture={picture} framing={framing} onChange={setFraming} />}

      <div className="panel-row">
        <button
          type="button"
          className={picture ? '' : 'primary'}
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {busy ? 'Opening' : picture ? 'Choose another picture' : 'Choose a picture'}
        </button>
        {image && (
          <button type="button" className="quiet" onClick={() => remove().catch(toastError)}>
            Remove picture
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label="Picture file"
        onChange={(e) => {
          void open(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {!picture && (
        <p className="hint">
          Dogear keeps a small copy, so your own file stays as it is and can be moved or deleted.
        </p>
      )}

      <div className="panel-row">
        <button
          type="button"
          className={picture ? 'primary' : ''}
          disabled={!picture || busy}
          onClick={() => save().catch(toastError)}
        >
          Save
        </button>
        <a className="button quiet" href="#/library">
          Cancel
        </a>
      </div>
    </main>
  )
}

const STEP = 0.05
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
}

function Frame(props: {
  picture: Prepared
  framing: Framing
  onChange: (change: (framing: Framing) => Framing) => void
}) {
  const { picture, framing, onChange } = props
  const url = useFileUrl(picture.data, picture.hash)
  const crop = cropOf(picture, framing)
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const whole = framing.shape === 'whole'

  const move = (dx: number, dy: number) =>
    onChange((now) => {
      const { x, y, w, h } = cropOf(picture, now)
      // Starting from what shows, so dragging back works at once after hitting an edge.
      return { ...now, x: x + w / 2 + dx, y: y + h / 2 + dy }
    })
  const zoomTo = (zoom: (now: number) => number) =>
    onChange((now) => {
      const { x, y, w, h } = cropOf(picture, now)
      const next = Math.min(MAX_ZOOM, Math.max(1, zoom(now.zoom)))
      return { ...now, x: x + w / 2, y: y + h / 2, zoom: next }
    })
  const spread = () => {
    const [a, b] = [...fingers.current.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }

  return (
    <>
      <fieldset className="shapes">
        <legend>Shape</legend>
        {SHAPES.map(({ id, name, ratio }) => (
          <label key={id}>
            <input
              type="radio"
              name="shape"
              className="sr-only"
              checked={framing.shape === id}
              onChange={() => onChange((now) => ({ ...now, shape: id }))}
            />
            <i style={{ aspectRatio: ratio ?? picture.width / picture.height }} />
            {name}
          </label>
        ))}
      </fieldset>

      <button
        type="button"
        className="crop"
        disabled={whole}
        aria-label={whole ? 'The whole picture shows' : 'Part that shows. Move it with the arrows.'}
        style={{ '--ratio': ratioOf({ ...picture, crop }) } as React.CSSProperties}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        }}
        onPointerMove={(e) => {
          const last = fingers.current.get(e.pointerId)
          if (!last) return
          const count = fingers.current.size
          const apart = spread()
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
          if (count === 2 && apart > 0) {
            const grown = spread() / apart
            zoomTo((now) => now * grown)
          }
          const { width, height } = e.currentTarget.getBoundingClientRect()
          move(
            ((last.x - e.clientX) / width / count) * crop.w,
            ((last.y - e.clientY) / height / count) * crop.h,
          )
        }}
        onPointerUp={(e) => fingers.current.delete(e.pointerId)}
        onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
        onKeyDown={(e) => {
          const arrow = ARROWS[e.key]
          if (!arrow) return
          e.preventDefault()
          move(...arrow)
        }}
      >
        <Cropped src={url} crop={crop} />
      </button>

      {!whole && (
        <>
          <label className="field">
            <span>Zoom</span>
            <input
              type="range"
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={framing.zoom}
              onChange={(e) => zoomTo(() => Number(e.target.value))}
            />
          </label>
          <p className="hint">Drag the picture to choose the part that shows.</p>
        </>
      )}
    </>
  )
}

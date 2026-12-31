import { useEffect, useState } from 'react'
import { DownloadProgress } from '../components/DownloadProgress'
import { Icon } from '../components/Icon'
import type { Lesson } from '../db'
import { megabytes } from '../dictionaries'
import { clock } from '../lib/cues'
import { language } from '../lib/languages'
import { cancelJob, type Job, startJob, stoppedWith, useJob } from './job'
import { fits, type ModelId, modelsFor, sizeOf } from './models'
import { ask, canListen, type Info } from './native'

/** Makes subtitles, or times the ones that there are, by listening. Shown while making them. */
export function Automatic(props: {
  lesson: Lesson
  hasText: boolean
  /** Whether anything is left to do. Otherwise it only shows when it is asked for. */
  needed: boolean
  /** How often it was asked for, which opens it. */
  asked: number
  onStart: () => Promise<void>
}) {
  const { lesson, hasText } = props
  const job = useJob()
  const idle = job.stage === 'idle'
  const [info, setInfo] = useState<Info>()
  const [stopped, setStopped] = useState<ModelId | null>(null)
  const [chosen, setChosen] = useState<ModelId>()
  const [music, setMusic] = useState(false)

  // Again when something ended, since a model may have come in.
  useEffect(() => {
    if (!idle || !canListen) return
    ask('info').then(setInfo, () => {})
    stoppedWith(lesson.id).then(setStopped, () => {})
  }, [idle, lesson.id])

  if (!canListen) return null
  if (!idle) {
    return (
      <section className="automatic running" aria-label="Automatic subtitles">
        {job.lessonId === lesson.id ? (
          <Running job={job} />
        ) : (
          <p className="hint">Dogear is listening to another lesson. This one can go next.</p>
        )}
      </section>
    )
  }
  if (!info) return null
  const trouble = !!job.problem || !!stopped
  if (!props.needed && !props.asked && !trouble) return null

  const models = modelsFor(lesson.lang, info.memory)
  // The one that was too much last time isn't suggested again.
  const first = (stopped && models.find((id) => id !== stopped)) || (models[0] as ModelId)
  const here = models.find((id) => info.models.includes(id))
  const model = chosen ?? (stopped ? first : (here ?? first))
  const start = async (purpose: 'write' | 'time') => {
    // The lines on the page are stored first, since those are the ones to go by.
    await props.onStart()
    await startJob({ lessonId: lesson.id, model, purpose, music })
  }

  return (
    <section className="automatic" aria-label="Automatic subtitles">
      <details key={props.asked} open={!hasText || trouble || props.asked > 0}>
        <summary className="button soft">
          <Icon name="headphones" />
          Let Dogear do it
        </summary>
        <p className="hint">
          {hasText
            ? 'Dogear can listen and find when each line is spoken. '
            : `Dogear can listen and write down what is said in ${language(lesson.lang).name}. `}
          Everything stays on this device. It makes mistakes, so check the lines as you listen.
        </p>
        {job.problem && job.lessonId === lesson.id && (
          <p className="problem" role="alert">
            {job.problem.message}
          </p>
        )}
        {stopped && !job.problem && (
          <p className="problem">
            Dogear was closed while it was listening. If it closed by itself, this device probably
            ran out of memory. The smaller download needs less.
          </p>
        )}
        <fieldset className="models">
          <legend className="hint">Listen with</legend>
          {models.map((id) => (
            <label key={id}>
              <input
                type="radio"
                name="model"
                checked={id === model}
                onChange={() => setChosen(id)}
              />
              <span>
                {id === 'small' ? 'The smaller one' : 'The better one'}
                <small>
                  {info.models.includes(id)
                    ? 'On this device'
                    : `${megabytes(sizeOf(id))} to download once`}
                  {id === 'small' && ', makes more mistakes'}
                  {!fits(id, info.memory) && ', may be too much for the memory of this device'}
                </small>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={music} onChange={(e) => setMusic(e.target.checked)} />
          <span>This is a song, or has loud music all the time</span>
        </label>
        <div className="panel-row">
          {hasText && (
            <button type="button" className="primary" onClick={() => start('time')}>
              Time these lines
            </button>
          )}
          <button
            type="button"
            className={hasText ? undefined : 'primary'}
            onClick={() => start('write')}
          >
            {hasText ? 'Replace them with what is said' : 'Write down what is said'}
          </button>
        </div>
      </details>
    </section>
  )
}

function Running({ job }: { job: Job }) {
  const { stage, at, of } = job
  const loading = stage === 'downloading'
  return (
    <>
      <DownloadProgress
        label={loading ? 'Downloading' : 'Listening'}
        status={
          stage === 'starting' || of === 0
            ? 'Getting ready'
            : loading
              ? `Downloading, ${megabytes(at)} of ${megabytes(of)}`
              : `Listening, ${clock(at)} of ${clock(of)}`
        }
        spinning={stage !== 'downloading' || of === 0}
        received={at}
        total={of}
        onCancel={cancelJob}
      />
      <p className="hint">
        You can read something else meanwhile. Keep Dogear open until this is done.
      </p>
    </>
  )
}

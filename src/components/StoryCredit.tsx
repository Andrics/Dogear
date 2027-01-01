import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import type { Credit } from '../lib/stories'

const Link = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
)

/** Names everyone who made a story, which its license asks for. */
export function StoryCredit({ lessonId, credit }: { lessonId: string; credit: Credit }) {
  const recording = useLiveQuery(() => db.recordings.get(lessonId), [lessonId])
  const voice = recording?.voice
  return (
    <p className="hint story-credit">
      Written by {credit.text}.{credit.adaptation && ` Adapted by ${credit.adaptation}.`}
      {credit.translation && ` Translated by ${credit.translation}.`}
      {credit.pictures && ` Picture by ${credit.pictures}.`} From{' '}
      <Link href={credit.url}>{credit.project}</Link>, under{' '}
      <Link href={credit.licenseUrl}>{credit.license}</Link>, laid out for Dogear.
      {voice && (
        <>
          {' '}
          Read by {voice.name}. Recording from{' '}
          <Link href={voice.url}>{voice.project ?? 'Global Storybooks'}</Link>, under{' '}
          <Link href={voice.licenseUrl}>{voice.license}</Link>, joined and made smaller for Dogear.
        </>
      )}
    </p>
  )
}

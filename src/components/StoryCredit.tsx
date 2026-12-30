import type { Credit } from '../lib/stories'

const Link = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
)

/** Names everyone who made a story, which its license asks for. */
export function StoryCredit({ credit }: { credit: Credit }) {
  return (
    <p className="hint story-credit">
      Written by {credit.text}.{credit.adaptation && ` Adapted by ${credit.adaptation}.`}
      {credit.translation && ` Translated by ${credit.translation}.`}
      {credit.pictures && ` Picture by ${credit.pictures}.`} From{' '}
      <Link href={credit.url}>{credit.project}</Link>, under{' '}
      <Link href={credit.licenseUrl}>{credit.license}</Link>, laid out for Dogear.
    </p>
  )
}

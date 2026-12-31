import { DIFFICULTIES, type Difficulty } from '../lib/difficulty'

/** How hard a lesson is, with as many bars filled as its level. */
export function LevelFlair({ level }: { level: Difficulty }) {
  return (
    <span className="level-flair" title="An estimate from its words and sentences">
      <span className="level-bars" aria-hidden="true">
        {DIFFICULTIES.map((d) => (
          <i key={d.level} className={d.level <= level ? 'on' : ''} />
        ))}
      </span>
      {DIFFICULTIES[level - 1]?.name}
    </span>
  )
}

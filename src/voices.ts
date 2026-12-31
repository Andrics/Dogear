import { useEffect, useState } from 'react'
import { hasTaiwaneseVoice, hasVoice } from './speech'
import { useSettings } from './store'

/** Whether the device can read a language aloud. Null for as long as it isn't known. */
export function useVoice(lang: string): boolean | null {
  const [voice, setVoice] = useState<boolean | null>(null)
  useEffect(() => {
    let wanted = true
    void hasVoice(lang).then((found) => wanted && setVoice(found))
    return () => {
      wanted = false
    }
  }, [lang])
  return voice
}

/** Whether a mainland voice reads Chinese although the zhuyin gives the pronunciation of Taiwan. */
export function useMainlandInstead(): boolean {
  const { lang, chineseReadings } = useSettings()
  const asked = lang === 'zh' && chineseReadings === 'zhuyin'
  const [instead, setInstead] = useState(false)
  useEffect(() => {
    if (!asked) return
    let wanted = true
    void Promise.all([hasVoice('zh'), hasTaiwaneseVoice()]).then(
      ([any, taiwanese]) => wanted && setInstead(any === true && taiwanese === false),
    )
    return () => {
      wanted = false
    }
  }, [asked])
  return asked && instead
}

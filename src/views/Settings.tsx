import { useRef } from 'react'
import { CharactersChoice } from '../components/ChineseOptions'
import { Corrections } from '../components/Corrections'
import { FeedbackAddress } from '../components/FeedbackAddress'
import { toast, toastError } from '../components/Toast'
import { db } from '../db'
import { createBackup, mergeBackup, parseBackup } from '../lib/backup'
import { mergeCuts, readCuts } from '../lib/cuts'
import { LANGUAGES } from '../lib/languages'
import { mergePictures, readPictures, savePictures } from '../lib/pictures'
import { localDate } from '../lib/progress'
import { ListeningSettings } from '../listening/ListeningSettings'
import { accept, saveFile } from '../platform'
import { loadVocabulary, updateSettings, useSettings } from '../store'
import { DeepLSettings } from './DeepLSettings'
import { DictionarySettings } from './DictionarySettings'
import { JapaneseSettings } from './JapaneseSettings'
import { NotificationSettings } from './NotificationSettings'
import { SyncSettings } from './SyncSettings'
import { UpdateSettings } from './UpdateSettings'

export function Settings() {
  const settings = useSettings()
  const file = useRef<HTMLInputElement>(null)

  const restore = async (source: string) => {
    const backup = parseBackup(source)
    // Read before anything is stored, since a damaged file should change nothing.
    const pictures = await readPictures(source)
    const corrections = readCuts(source)
    const result = await mergeBackup(db, backup)
    const changed = await mergePictures(db, pictures)
    const corrected = await mergeCuts(db, corrections)
    await loadVocabulary(settings.lang)
    toast(
      result.lessons + result.terms + result.sentences + changed + corrected === 0
        ? 'Everything in that file was already here'
        : `Brought in lessons: ${result.lessons}, words: ${result.terms}, sentences: ${result.sentences}, pictures: ${changed}, corrected words: ${corrected}`,
    )
  }

  return (
    <main className="page narrow">
      <h1>Settings</h1>

      <section className="settings">
        <h2>Reading</h2>
        <label className="setting">
          <span>Colours</span>
          <select
            value={settings.theme}
            onChange={(e) => updateSettings({ theme: e.target.value as typeof settings.theme })}
          >
            <option value="auto">Same as this device</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label className="setting">
          <span>Words to read each day</span>
          <input
            type="number"
            min={50}
            max={50000}
            step={50}
            defaultValue={settings.dailyGoal}
            onBlur={(e) => {
              const dailyGoal = Math.round(Number(e.target.value))
              if (dailyGoal >= 50 && dailyGoal <= 50000) void updateSettings({ dailyGoal })
              else e.target.value = String(settings.dailyGoal)
            }}
          />
        </label>
        <label className="setting">
          <span>Voice speed</span>
          <select
            value={settings.speechRate}
            onChange={(e) => updateSettings({ speechRate: Number(e.target.value) })}
          >
            {[0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5].map((rate) => (
              <option key={rate} value={rate}>
                {rate}×
              </option>
            ))}
          </select>
        </label>
      </section>

      <NotificationSettings />

      <section className="settings">
        <h2>Looking things up</h2>
        <label className="setting">
          <span>Translate into</span>
          <select
            value={settings.translateTo}
            onChange={(e) => updateSettings({ translateTo: e.target.value })}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <span>
            Look words up as soon as I tap them
            <small>
              A word that isn't in a dictionary on this device is sent to Wiktionary. Its
              definitions are in English. Sentences are only sent, to DeepL if you add a key below
              and to MyMemory otherwise, when you press Translate or drag over words in a video.
            </small>
          </span>
          <input
            type="checkbox"
            checked={settings.autoLookup}
            onChange={(e) => updateSettings({ autoLookup: e.target.checked })}
          />
        </label>
      </section>

      <DictionarySettings />

      {settings.lang === 'ja' && <JapaneseSettings />}
      {settings.lang === 'zh' && (
        <section className="settings" aria-label="Chinese">
          <h2>Chinese</h2>
          <CharactersChoice />
        </section>
      )}

      <Corrections key={settings.lang} />

      <ListeningSettings />

      <DeepLSettings />

      <SyncSettings />

      <section className="settings">
        <h2>Backup</h2>
        <p>
          A backup holds all your words, sentences, lessons, their pictures and progress. Opening
          one adds to what is there, and the latest change to each word wins. Audio isn't included.
        </p>
        <div className="panel-row">
          <button
            type="button"
            className="primary"
            onClick={() =>
              Promise.all([createBackup(db), savePictures(db), db.cuts.toArray()])
                .then(([backup, pictures, corrections]) =>
                  saveFile(
                    `dogear-backup-${localDate()}.json`,
                    JSON.stringify({ ...backup, pictures, corrections }),
                    'application/json',
                  ),
                )
                .catch(toastError)
            }
          >
            Save a backup
          </button>
          <button type="button" onClick={() => file.current?.click()}>
            Open a backup
          </button>
          <input
            ref={file}
            type="file"
            accept={accept('.json,application/json')}
            hidden
            aria-label="Backup file"
            onChange={(e) => {
              const input = e.currentTarget
              input.files?.[0]
                ?.text()
                .then(restore)
                .catch(toastError)
                .finally(() => {
                  input.value = ''
                })
            }}
          />
        </div>
      </section>

      <UpdateSettings />

      <section className="settings">
        <h2>About</h2>
        <p>
          Dogear is free and open source, under the AGPL-3.0 license.{' '}
          <a href="https://github.com/Andrics/Dogear" target="_blank" rel="noreferrer">
            See the code, or report a problem
          </a>
          .
        </p>
        <p>
          It's still being made and isn't final. Feedback is very welcome at <FeedbackAddress />.
        </p>
        <p className="hint">
          Definitions come from <a href="https://en.wiktionary.org">Wiktionary</a>. Downloaded
          dictionaries are made from Wiktionary, from{' '}
          <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project">JMdict</a>{' '}
          by the <a href="https://www.edrdg.org/edrdg/licence.html">EDRDG</a> for Japanese, and from{' '}
          <a href="https://cc-cedict.org">CC-CEDICT</a> for Chinese. All are shared under{' '}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. The Japanese
          word splitter is <a href="https://github.com/lindera/lindera">Lindera</a>, with the IPADIC
          dictionary by the Nara Institute of Science and Technology (
          <a href="https://andrics.github.io/Dogear/ipadic-notice.txt">its notice</a>). The lists of
          word forms are made from <a href="https://github.com/adbar/simplemma">Simplemma</a> and
          its sources (
          <a href="https://andrics.github.io/Dogear/forms-notice.txt">their licenses</a>), and{' '}
          <a href="https://github.com/hermitdave/FrequencyWords">FrequencyWords</a>. Pitch accents
          come from <a href="https://clrd.ninjal.ac.jp/unidic/en/">UniDic</a> by the UniDic
          Consortium (<a href="https://andrics.github.io/Dogear/unidic-notice.txt">its notice</a>),
          and from <a href="https://open-jtalk.sourceforge.net/">Open JTalk</a> (
          <a href="https://andrics.github.io/Dogear/open-jtalk-notice.txt">its notices</a>).
          Simplified and traditional characters are converted with{' '}
          <a href="https://github.com/BYVoid/OpenCC">OpenCC</a> (
          <a href="https://www.apache.org/licenses/LICENSE-2.0">Apache License 2.0</a>), and pinyin
          comes from <a href="https://github.com/zh-lx/pinyin-pro">pinyin-pro</a>. Zhuyin follows
          the word list of <a href="https://github.com/openvanilla/McBopomofo">McBopomofo</a>, as
          spoken in Taiwan. Translations come from{' '}
          <a href="https://mymemory.translated.net">MyMemory</a>, or from DeepL with your own key.
        </p>
        <p className="hint">
          The easy stories come from{' '}
          <a href="https://www.africanstorybook.org">African Storybook</a> and its translators in
          the{' '}
          <a href="https://github.com/global-asp/global-asp">Global African Storybook Project</a>,
          under Creative Commons Attribution. The last page of each story names who made it.
        </p>
        <p className="hint">
          The difficulty of a lesson is worked out with word lists from{' '}
          <a href="https://github.com/hermitdave/FrequencyWords">FrequencyWords</a> by Hermit Dave,
          made from <a href="https://www.opensubtitles.org">OpenSubtitles</a> and changed for
          Dogear. They are shared under{' '}
          <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
        </p>
        <p className="hint">
          Automatic subtitles are made with{' '}
          <a href="https://github.com/k2-fsa/sherpa-onnx">sherpa-onnx</a> (
          <a href="https://www.apache.org/licenses/LICENSE-2.0">Apache License 2.0</a>), which finds
          speech with <a href="https://github.com/snakers4/silero-vad">Silero VAD</a>. The models
          are <a href="https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3">Parakeet TDT 0.6B v3</a>{' '}
          by NVIDIA, made smaller by the makers of sherpa-onnx and shared under{' '}
          <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, and{' '}
          <a href="https://github.com/openai/whisper">Whisper</a> by OpenAI, under the MIT license.
        </p>
      </section>
    </main>
  )
}

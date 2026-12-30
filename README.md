# Dogear

[![Latest version](https://img.shields.io/github/v/release/Andrics/Dogear?style=for-the-badge&label=latest&color=2f6fbb)](https://github.com/Andrics/Dogear/releases/latest)
[![Windows downloads](https://img.shields.io/github/downloads/Andrics/Dogear/Dogear-Setup.exe?displayAssetName=false&style=for-the-badge&label=Windows%20downloads&color=7a4fb5)](https://github.com/Andrics/Dogear/releases)
[![Android downloads](https://img.shields.io/github/downloads/Andrics/Dogear/Dogear.apk?displayAssetName=false&style=for-the-badge&label=Android%20downloads&color=7a4fb5)](https://github.com/Andrics/Dogear/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/Andrics/Dogear/release.yml?branch=main&style=for-the-badge&logo=github&label=tests)](https://github.com/Andrics/Dogear/actions/workflows/release.yml)
[![License](https://img.shields.io/github/license/Andrics/Dogear?style=for-the-badge&color=d4a72c)](LICENSE)

Learn a language by reading and listening to things you actually like. Tap a word to see what it means, and Dogear remembers which words you know, so every page gets easier.

Dogear is free and open source. There is no Dogear account, no subscription and no server. Your lessons and words stay on your own device, and in your own Dropbox if you choose to sync.

## What it does

- **Read anything.** Paste text, or open an e-book (EPUB), subtitles (SRT, VTT), a text file or a saved web page.
- **See what you know.** New words, words you're learning and words you know look different on every page. The library counts how many words of each lesson are known, seen and unknown, and **Lesson info** in a lesson's menu adds a preview, so you can pick one that suits you.
- **Save words and sentences.** Any word, phrase or whole sentence can become a card to review, with its meaning.
- **Look words up in place.** Definitions come from Wiktionary or a dictionary you download, sentence translations from MyMemory, or from DeepL with your own key.
- **Download dictionaries.** Get one for each language you want, inside the app, and look words up without internet. Japanese comes with kana and Chinese with pinyin. No dictionary is included, so the app stays small, and removing one frees its space.
- **Start with easy stories.** Download illustrated children's stories in 27 languages, sorted by how much text they have, one by one or all at once. Many sentences come with their English translation.
- **Read Japanese.** One more download finds whole words in Japanese lessons and shows furigana or romaji above them.
- **Listen.** Your device reads lessons aloud sentence by sentence. If you have a recording, add it. With subtitles, the text follows the audio.
- **Watch.** Open a video from your device with its subtitles. They scroll along below it, or show as captions on the full screen. Tap a word to look it up, or drag over several to translate them. The video plays from where it is, so it takes no extra space, unless you choose to sync it.
- **Make subtitles.** If a video or a recording has none, paste its text and tap as each line starts, or type the lines as you listen. You can fix, split and move lines, and save them as an SRT file for any player.
- **Swap parts of a lesson.** Replace its text, audio or video, and undo it if that was a mistake. Your words and saved sentences stay. If two devices give one lesson different texts, both are kept.
- **Give lessons a picture.** Choose one for any lesson from its menu in the library, pick a shape, and drag or zoom to the part that should show, or take the whole picture. Dogear keeps a small copy, usually 50 to 200 KB.
- **Review.** Saved words and sentences come back just before you'd forget them, by recalling the meaning or typing the word. The timing comes from [FSRS](https://github.com/open-spaced-repetition/awesome-fsrs/wiki), which learns from your answers how hard each word is for you. Known words you gave a meaning come back for a check every few months, at most ten a day.
- **Keep track.** The stats page shows the time you spent reading, listening, watching and reviewing, the words you read and learned, your daily goal and your days in a row.
- **Get reminded.** In the Windows and Android apps, choose a time and days for a reminder to study, in your own words. It stays quiet on days when you already have. Dogear can also tell you about new versions this way. Both are off until you turn them on.
- **Switch devices.** Connect your own Dropbox, and your words, lessons and progress follow you between computer and phone. Neither has to be on for the other to catch up.
- **Keep your place.** Add bookmarks to a lesson, and go straight back to the latest one when you open it.
- **Bring your words along.** Import a word list as CSV, export one for Anki or a spreadsheet, and save everything to a backup file.

There are 30 languages, including ones written without spaces such as Chinese and Japanese. Nine come with a short starter story: Spanish, French, German, Italian, Portuguese, Dutch, Russian, Japanese and Chinese.

## Windows

[**Download Dogear for Windows**](https://github.com/Andrics/Dogear/releases/latest/download/Dogear-Setup.exe) and open the file. Choose a folder, or keep the suggested one, and press **Install**. It adds Dogear to the Start menu.

Windows may say it doesn't recognize the app, because the installer isn't signed with a paid certificate. If you downloaded it from the link above, choose **More info**, then **Run anyway**.

When a newer version is out, Dogear says so in the library and in **Settings**. Open **What's new** to see what it brings. Press **Download**, then **Restart and update**. It stays in the folder you chose, and your lessons and words stay too, even if you uninstall Dogear in between.

Version 0.5.0 and older can't do this yet, so download and open the newer installer once. Doing that later, and choosing a different folder, moves Dogear there.

The folder is for the program. Your lessons, words and downloaded dictionaries are kept in your Windows profile, in `%APPDATA%\Dogear`, whichever folder you choose.

If you've been using Dogear in a browser, its words don't move over on their own. Connect both to [the same Dropbox](#sync-between-devices), or choose **Save a backup** in Settings in the browser, then **Open a backup** in Settings in the Windows app.

## Android

[**Download Dogear for Android**](https://github.com/Andrics/Dogear/releases/latest/download/Dogear.apk) on your phone and open the file. Your phone may ask you to allow installing apps from your browser. The app works on its own and doesn't need your computer.

When a newer version is out, Dogear says so in the library and in **Settings**. Open **What's new** to see what it brings. Press **Download**, then **Install**. Your phone asks you to confirm, and the first time also to allow installing from Dogear. Your lessons and words stay. Version 0.5.0 and older can't do this yet, so download and open the newer file once.

Uninstalling Dogear from your phone erases them there, so sync or save a backup first.

## Run it in your browser

This works on Windows, macOS and Linux. You need [Node.js](https://nodejs.org) 24 or newer.

```sh
git clone https://github.com/Andrics/Dogear.git
cd Dogear
npm install
npm start
```

Dogear opens at <http://localhost:4173>. Your words belong to that address in that browser, so keep using the same one, and sync or save a backup from Settings now and then.

To update, run `git pull`, `npm install` and `npm start` in the same folder.

## Sync between devices

You need a Dropbox account. A free one is enough. On each device:

1. Open **Settings** and, under **Sync between devices**, press **Get a code from Dropbox**.
2. Sign in to the same Dropbox account and allow access. Dogear can only see its own folder there.
3. Paste the code into Dogear and press **Connect**.

Dogear then syncs by itself while it's open and online. If you use two devices at once, the changes from both are kept, and the latest change to a word wins. Lesson pictures come along too. Audio you added stays on the device you added it to.

Videos only sync if you want them to, because they are large and a free Dropbox holds 2 GB. Turn on **Sync videos on this device** in Settings, on each device that should send and fetch them. For a single video, use **Sync this video** in the menu of its lesson in the library. That choice counts on all your devices and wins over the setting. Keep Dogear open while a video is on its way. If it's interrupted, it goes on from there next time.

## Notifications

In the Windows and Android apps, **Settings** has two kinds, each with its own switch: a reminder to study, and news of a new version. Both also come while Dogear is closed. They are set for each device separately.

On Windows, nothing of Dogear keeps running for this. Windows' own Task Scheduler starts it for a few seconds, without a window. Turning the switch off, or uninstalling Dogear, removes that task again. If the computer was off at the time of a reminder, it comes later the same day.

Android may show a reminder some minutes later than the time you chose, or up to an hour if the phone has been lying still, to save battery.

## Translating with DeepL

In the Windows and Android apps, you can add your own [DeepL API key](https://www.deepl.com/pro-api) in **Settings**. The key is encrypted with the protection Windows or Android offers, and only the app itself can use it, to ask DeepL for a translation. The page that shows your lessons can't read it back. It stays out of sync, backups and logs, so add it on each device.

No app can protect a key from harmful software that has already taken over your device. If you suspect that, replace the key in your DeepL account.

The browser version can't use DeepL, because DeepL doesn't answer web pages.

## Building the Android app

The Android app is the same app, wrapped with [Capacitor](https://capacitorjs.com). You need Android Studio, or a JDK 21 and the Android SDK:

```sh
npm install
npm run android:sync
cd android && ./gradlew assembleDebug
```

The app ends up in `android/app/build/outputs/apk/debug/`. Every pull request that changes the app also builds one, which you can download from that pull request's checks.

## Building the Windows app

The Windows app is the same app in a window of its own, made with [Electron](https://www.electronjs.org). `npm run desktop` opens it on any computer. On Windows, `npm run desktop:installer` makes the installer in `release/`.

## Publishing a new version

Run `npm version minor --no-git-tag-version` in a pull request, and write what is new at the top of [CHANGELOG.md](CHANGELOG.md), as a list in plain words. The apps show it under **What's new** when they offer the update, and the release's page has it too. A test fails when it's missing. Merging it builds and tests both apps, then publishes them together as one release. The release's `update.json` tells the installed apps about the new version, and how to check that what they downloaded is the released file.

## What leaves your device

- The word you tap, or see in a review without a saved meaning, is sent to Wiktionary, unless a dictionary you downloaded has it. You can turn this off in Settings, and then it's only sent when you ask.
- Opening Settings checks GitHub for dictionaries, and opening Easy stories checks it for stories and shows their pictures. That is also where they are downloaded from.
- The Windows and Android apps ask GitHub whether there is a newer version when they start. You can turn this off in Settings. If you turn on notifications about new versions, they also ask once a day while they're closed. Updates are downloaded from GitHub too, only when you press Download.
- A sentence is sent to MyMemory only when you press Translate, or drag over words while watching a video. With a DeepL key of your own, it goes to DeepL instead, and to MyMemory only for languages DeepL doesn't have.
- Some voices, depending on your device, read text aloud through the maker's servers.
- If you connect Dropbox to sync, your words, lessons, their pictures and progress go to a folder in your own Dropbox. So do your videos, if you turn that on.

Nothing else is sent anywhere.

## Working on it

```sh
npm run dev        # start with live reload
npm test           # unit tests
npm run e2e        # browser tests, on a computer and a phone screen
npm run test:android  # the installed Android app, on a connected device
npm run test:desktop  # the desktop app, after npm run build
npm run lint       # style and common mistakes
npm run typecheck
```

The browser tests need Chromium once: `npx playwright install chromium`.

| Where                              | What                                                                                                 |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `src/lib`                          | The rules, with no screen or storage: splitting text, stages and reviews, importing, merging backups |
| `src/db.ts`, `src/store.ts`        | What is stored on the device, and the only code that changes it                                      |
| `src/views`, `src/components`      | The screens                                                                                          |
| `src/sync`                         | Keeping devices in step through a shared file store, and the Dropbox connection                      |
| `src/dictionaries.ts`                | Downloading dictionaries, and looking words up in them                                               |
| `dictionaries`                       | Makes the dictionary files from their original sources                                               |
| `src/stories.ts`                     | Downloading stories as lessons                                                                       |
| `stories`                            | Picks the stories that may be shared, and makes their files                                          |
| `src/videos.ts`                      | Opening videos, from where they are or from a synced copy                                                                |
| `src/platform.ts`, `src/speech.ts` | What differs between a browser and the apps                                                          |
| `src/updates.ts`                     | Updating the apps from inside, with `desktop/updates.js` and `UpdatesPlugin.java`                    |
| `src/notifications.ts`               | What notifications the person wants. `desktop/notifications.js` and `Notices.java` show them         |
| `updates`                            | Describes each release for the installed apps                                                       |
| `desktop`                          | The window and installer for Windows                                                                 |
| `src/data/starters.ts`             | The starter stories                                                                                  |

The Dropbox app key in `src/sync/index.ts` isn't a secret. If you publish your own version, use your own key by setting `VITE_DROPBOX_APP_KEY` when you build: [create an app](https://www.dropbox.com/developers/apps/create) with access to its app folder only, and allow it to read and write files (`files.content.read`, `files.content.write`, `files.metadata.read`).

The dictionaries and stories are made by a [workflow](.github/workflows/dictionaries.yml), every month and whenever their code changes, and published on GitHub Pages. In your own copy, set Pages to use GitHub Actions in the repository settings, and build with `VITE_DICTIONARIES_URL` set to the address of your Pages, ending in a slash.

Bug reports and pull requests are welcome. A starter story in another language is a good first one.

## License

[AGPL-3.0](LICENSE). You can use, change and share Dogear, and if you offer a changed version to others, you share its code too. The starter stories were written for this project and fall under the same license.

The dictionaries aren't part of the app and have their own license, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). They are made from [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project), the property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/) and used in conformance with the Group's [licence](https://www.edrdg.org/edrdg/licence.html), from [CC-CEDICT](https://cc-cedict.org), and from [Wiktionary](https://en.wiktionary.org).

The easy stories aren't part of the app either. They come from [African Storybook](https://www.africanstorybook.org) and the translators of the [Global African Storybook Project](https://github.com/global-asp/global-asp), under [Creative Commons Attribution](https://creativecommons.org/licenses/by/4.0/). Only stories whose text and pictures both allow it are offered, and each one names who made it on its last page.

Dogear is an independent project and isn't connected to any other language learning service.

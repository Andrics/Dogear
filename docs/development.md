# Working on Dogear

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
| `src/owndictionaries.ts`             | Adding people's own dictionaries, which `src/importer.worker.ts` reads and packs                     |
| `dictionaries`                       | Makes the dictionary files from their original sources                                               |
| `src/stories.ts`                     | Downloading stories as lessons                                                                       |
| `stories`                            | Picks the stories that may be shared, joins their recordings, and makes their files                  |
| `src/videos.ts`                      | Opening videos, from where they are or from a synced copy                                                                |
| `src/youtube`                        | Downloading from YouTube, with `desktop/youtube` and the Android app's `youtube` folder              |
| `src/listening`                      | Making and timing subtitles by listening, with `desktop/listening` and the Android app's `listening` folder |
| `src/platform.ts`, `src/speech.ts` | What differs between a browser and the apps                                                          |
| `src/updates.ts`                     | Updating the apps from inside, with `desktop/updates.js` and `UpdatesPlugin.java`                    |
| `src/notifications.ts`               | What notifications the person wants. `desktop/notifications.js` and `Notices.java` show them         |
| `updates`                            | Describes each release for the installed apps, and keeps the readme's links and download counts                                                       |
| `desktop`                          | The window and installer for Windows                                                                 |
| `src/lib/difficulty.ts`            | How hard a lesson is                                                                                 |
| `levels`                           | Makes the lists of common words for that, and measures how well it works                             |
| `src/data/starters.ts`             | The starter stories                                                                                  |

The Dropbox app key in `src/sync/index.ts` isn't a secret. If you publish your own version, use your own key by setting `VITE_DROPBOX_APP_KEY` when you build: [create an app](https://www.dropbox.com/developers/apps/create) with access to its app folder only, and allow it to read and write files (`files.content.read`, `files.content.write`, `files.metadata.read`).

The lists of common words in `src/data/levels` come with the app. To make them again, run `levels/get.sh <folder>` and `node levels/build.ts <folder>`. Then run `node levels/check.ts <folder>`, which shows the levels of English texts graded by a publisher, and of stories and news articles that are the same in every language.

The dictionaries and stories are made by a [workflow](../.github/workflows/dictionaries.yml), every month and whenever their code changes, and published on GitHub Pages. In your own copy, set Pages to use GitHub Actions in the repository settings, and build with `VITE_DICTIONARIES_URL` set to the address of your Pages, ending in a slash. To make only the stories, run `stories/get.sh <folder>` and `node stories/build.ts <folder> <results>`. It needs ffmpeg, about 2 GB of space and some minutes, and it says which recordings it left out because their length doesn't fit the text. For the short sentences, run `stories/getsentences.sh <folder>` and `node stories/buildsentences.ts <folder> <results>`, which takes a few minutes too.

The audiobooks are listed in `stories/books.json`. Dogear doesn't publish their recordings, which the app downloads from the Internet Archive. When each sentence is read is found with the models for automatic subtitles, which takes too long to do every month, so the results are kept in `stories/books`. To add a book, add it to the list and run `node stories/matchbooks.ts <folder with the models> <language>-<book> stories/books`. It names the chapters whose recording doesn't fit the text, which are left out. Only add books that are in the public domain in the United States and whose author died more than 70 years ago. `node stories/buildbooks.ts <results>` makes the files that are published.

The lists of word forms are made there too, by `dictionaries/forms.py` and `dictionaries/forms.ts`. To see how well counting with them works, run `node dictionaries/measure.ts <folder with treebanks> <folder with the lists>`, with copies of some [Universal Dependencies](https://universaldependencies.org) repositories. A language is only offered when its count is less than 10% off for the 3,000 most common words of an everyday text (`groupingOf` in `src/lib/forms.ts`).

Bug reports and pull requests are welcome. A starter story in another language is a good first one.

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

## The YouTube downloader

The Windows app downloads [yt-dlp](https://github.com/yt-dlp/yt-dlp) when it's first needed, and only runs it with its makers' signature (`desktop/youtube/tool.js`). The Android app uses [NewPipe Extractor](https://github.com/TeamNewPipe/NewPipeExtractor). When YouTube changes something, raise its version in `android/app/build.gradle`.

The automatic tests never ask YouTube for anything. To see whether downloading still works on Windows, run `npm run build:desktop` and `node tests/desktop/youtube.ts` on your own computer.

It must not get around blocks, sign-in, age or payment limits, or copy protection.

It is a part of its own, so it can be taken out:

1. Delete `src/youtube`, `desktop/youtube`, `desktop/vite.config.ts`, `android/app/src/main/java/io/github/andrics/dogear/youtube`, `android/app/src/androidTest`, `tests/fixtures/youtube` and the tests with `youtube` in their name.
2. Search for `youtube` (in any case) and `mux` in what is left, and remove those lines. Each place is a few lines long. Keep `uri` in `src/videos.ts` and the serving of `app://dogear/videos/` if videos that people already downloaded should still play.

## Automatic subtitles

The apps listen with [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). Neither the engine nor its models are part of the app. They are downloaded when someone first uses them, and `src/listening/data/models.json` has the address, size and SHA-256 of every file. Nothing with another hash is ever kept or run.

The page reads the sound of a recording and decides what to listen to (`src/listening/listen.ts`), so it works the same in both apps. The apps only find speech and understand it: `desktop/listening/engine.js` in a process of its own, and `SherpaOnnx.java` on Android. To time a text that is there already, `src/listening/timing.ts` compares its letters with those that were heard.

To use a newer sherpa-onnx, change `models.json`. The entries for Android point at one library inside the release's `static-link-onnxruntime` package, by its place in that file, so that only this part is downloaded. Compare `Configs.java` with the [Kotlin code](https://github.com/k2-fsa/sherpa-onnx/tree/master/sherpa-onnx/kotlin-api) of the same version too, because the library reads all of those fields by name.

The automatic tests use a stand-in, since each model is hundreds of megabytes. To try the real ones, see `tests/listening.ts`.

## Publishing a new version

Run `npm version minor --no-git-tag-version` in a pull request, and write what is new at the top of [CHANGELOG.md](../CHANGELOG.md), as a list in plain words. The apps show it under **What's new** when they offer the update, and the release's page has it too. A test fails when it's missing. Merging it builds and tests both apps, then publishes them together as one release, with the version in the file names. After that it points the download links in the readme and the guide at the new files, in a commit of its own. The release's `update.json` tells the installed apps about the new version, and how to check that what they downloaded is the released file.

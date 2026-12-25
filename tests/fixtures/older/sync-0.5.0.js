// @ts-nocheck
// Built with Rolldown from src/db.ts and src/sync/engine.ts of version 0.5.0. Not to be edited: it shows
// how the app that people already have treats what newer versions write.
import Dexie from "dexie";
import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
// src/db.ts
var AppDatabase = class extends Dexie {
	lessons;
	recordings;
	/** They stay out of backups and sync, since a video's place is different on each device. */
	videos;
	videoHandles;
	terms;
	activity;
	/** What was deleted, so a merge doesn't bring it back. */
	tombstones;
	lookups;
	/** Downloaded dictionaries. They stay out of backups and sync, since each device can get its own. */
	dictionaries;
	dictionaryBlocks;
	meta;
	constructor(name = "dogear") {
		super(name);
		this.version(1).stores({
			lessons: "id, lang",
			recordings: "lessonId",
			terms: "id, lang",
			activity: "id, lang",
			tombstones: "id",
			lookups: "id",
			meta: "key"
		});
		this.version(2).stores({
			dictionaries: "lang",
			dictionaryBlocks: "[lang+n], lang"
		});
		this.version(3).stores({
			videos: "lessonId",
			videoHandles: "lessonId"
		});
	}
};
new AppDatabase();
// src/lib/terms.ts
function termId(lang, parts) {
	return `${lang}|${parts.join(" ")}`;
}
function isStatus(value) {
	return Number.isInteger(value) && value >= 0 && value <= 5;
}
// src/lib/backup.ts
/** Recordings are left out, because they would make the file far too big to pass around. */
async function createBackup(db) {
	return db.transaction("r", db.lessons, db.terms, db.activity, db.tombstones, async () => ({
		app: "dogear",
		version: 1,
		exportedAt: Date.now(),
		lessons: await db.lessons.toArray(),
		terms: await db.terms.toArray(),
		activity: await db.activity.toArray(),
		tombstones: await db.tombstones.toArray()
	}));
}
const text = (v) => typeof v === "string";
const number = (v) => typeof v === "number" && Number.isFinite(v);
const strings = (v) => Array.isArray(v) && v.every(text);
function isLesson(v) {
	return !!v && [
		v.id,
		v.lang,
		v.title,
		v.text,
		v.course
	].every(text) && [
		v.order,
		v.createdAt,
		v.updatedAt,
		v.openedAt,
		v.position,
		v.furthest
	].every(number) && [
		v.finishedAt,
		v.words,
		v.sentences
	].every(number) && strings(v.vocab) && (v.translations === void 0 || strings(v.translations)) && (v.cues === void 0 || Array.isArray(v.cues) && v.cues.every((c) => number(c?.start) && number(c?.end)));
}
function isTerm(v) {
	return !!v && [
		v.id,
		v.lang,
		v.text,
		v.meaning,
		v.note,
		v.context
	].every(text) && [
		v.createdAt,
		v.updatedAt,
		v.due
	].every(number) && isStatus(v.status) && strings(v.parts) && v.parts.length > 0 && v.id === termId(v.lang, v.parts);
}
function isActivity(v) {
	return !!v && [
		v.id,
		v.lang,
		v.date,
		v.device
	].every(text) && [
		v.read,
		v.saved,
		v.known,
		v.reviewed,
		v.updatedAt
	].every(number) && (v.time === void 0 || typeof v.time === "object" && v.time !== null && Object.values(v.time).every(number));
}
function isTombstone(v) {
	return !!v && text(v.id) && number(v.at);
}
function parseBackup(source) {
	let data;
	try {
		data = JSON.parse(source);
	} catch {
		throw new Error("This isn't a Dogear backup file.");
	}
	if (data?.app !== "dogear") throw new Error("This isn't a Dogear backup file.");
	if (data.version !== 1) throw new Error("This backup was made by a newer version of Dogear. Update the app first.");
	const list = (value, valid) => {
		if (!Array.isArray(value) || !value.every((v) => valid(v))) throw new Error("This backup file is damaged, so nothing was imported.");
		return value;
	};
	return {
		app: "dogear",
		version: 1,
		exportedAt: number(data.exportedAt) ? data.exportedAt : 0,
		lessons: list(data.lessons, isLesson),
		terms: list(data.terms, isTerm),
		activity: list(data.activity, isActivity),
		tombstones: list(data.tombstones, isTombstone)
	};
}
/**
* Two copies of one lesson. The latest change wins, except that opening a lesson or
* reading further on either device always counts.
*/
function mergeLesson(mine, theirs) {
	const merged = {
		...theirs.updatedAt > mine.updatedAt ? theirs : mine,
		createdAt: Math.min(mine.createdAt, theirs.createdAt),
		openedAt: Math.max(mine.openedAt, theirs.openedAt)
	};
	if (mine.text === theirs.text) {
		merged.furthest = Math.max(mine.furthest, theirs.furthest);
		merged.finishedAt = Math.max(mine.finishedAt, theirs.finishedAt);
	}
	return merged;
}
function sameLesson(a, b) {
	return a.updatedAt === b.updatedAt && a.createdAt === b.createdAt && a.openedAt === b.openedAt && a.furthest === b.furthest && a.finishedAt === b.finishedAt;
}
/**
* Brings a backup into this device. For each item the most recent change wins, so
* importing twice, or in either order on two devices, ends in the same place.
*/
async function mergeBackup(db, backup) {
	const tables = [
		db.lessons,
		db.recordings,
		db.videos,
		db.terms,
		db.activity,
		db.tombstones
	];
	return db.transaction("rw", tables, async () => {
		const before = new Map((await db.tombstones.toArray()).map((t) => [t.id, t.at]));
		const graves = new Map(before);
		for (const t of backup.tombstones) if (t.at > (graves.get(t.id) ?? 0)) graves.set(t.id, t.at);
		const lessons = new Map((await db.lessons.toArray()).map((l) => [l.id, l]));
		const terms = new Map((await db.terms.toArray()).map((t) => [t.id, t]));
		const activity = new Map((await db.activity.toArray()).map((a) => [a.id, a]));
		const newer = (mine, theirs, kind) => theirs.filter((item) => item.updatedAt > (mine.get(item.id)?.updatedAt ?? -1) && item.updatedAt > (graves.get(`${kind}:${item.id}`) ?? -1));
		const newLessons = backup.lessons.flatMap((theirs) => {
			if (theirs.updatedAt <= (graves.get(`lesson:${theirs.id}`) ?? -1)) return [];
			const mine = lessons.get(theirs.id);
			if (!mine) return [theirs];
			const merged = mergeLesson(mine, theirs);
			return sameLesson(mine, merged) ? [] : [merged];
		});
		const newTerms = newer(terms, backup.terms, "term");
		const newActivity = newer(activity, backup.activity, "activity");
		if (newLessons.length > 0) await db.lessons.bulkPut(newLessons);
		if (newTerms.length > 0) await db.terms.bulkPut(newTerms);
		if (newActivity.length > 0) await db.activity.bulkPut(newActivity);
		let changed = newLessons.length + newTerms.length + newActivity.length > 0;
		for (const lesson of newLessons) lessons.set(lesson.id, lesson);
		for (const term of newTerms) terms.set(term.id, term);
		for (const [id, at] of graves) {
			const split = id.indexOf(":");
			const kind = id.slice(0, split);
			const key = id.slice(split + 1);
			const item = kind === "lesson" ? lessons.get(key) : terms.get(key);
			if (item && item.updatedAt > at) {
				graves.delete(id);
				if (before.has(id)) await db.tombstones.delete(id);
			} else if (item && kind === "lesson") {
				changed = true;
				await db.lessons.delete(key);
				await db.recordings.delete(key);
				await db.videos.delete(key);
			} else if (item) {
				changed = true;
				await db.terms.delete(key);
			}
		}
		const newGraves = [...graves].filter(([id, at]) => before.get(id) !== at);
		if (newGraves.length > 0) await db.tombstones.bulkPut(newGraves.map(([id, at]) => ({
			id,
			at
		})));
		return {
			lessons: newLessons.length,
			terms: newTerms.length,
			changed
		};
	});
}
new Map([
	{
		code: "ar",
		name: "Arabic",
		nativeName: "العربية",
		speech: "ar-SA",
		rtl: true
	},
	{
		code: "ca",
		name: "Catalan",
		nativeName: "Català",
		speech: "ca-ES"
	},
	{
		code: "zh",
		name: "Chinese",
		nativeName: "中文",
		speech: "zh-CN",
		unspaced: true
	},
	{
		code: "cs",
		name: "Czech",
		nativeName: "Čeština",
		speech: "cs-CZ"
	},
	{
		code: "da",
		name: "Danish",
		nativeName: "Dansk",
		speech: "da-DK"
	},
	{
		code: "nl",
		name: "Dutch",
		nativeName: "Nederlands",
		speech: "nl-NL"
	},
	{
		code: "en",
		name: "English",
		nativeName: "English",
		speech: "en-US"
	},
	{
		code: "fi",
		name: "Finnish",
		nativeName: "Suomi",
		speech: "fi-FI"
	},
	{
		code: "fr",
		name: "French",
		nativeName: "Français",
		speech: "fr-FR"
	},
	{
		code: "de",
		name: "German",
		nativeName: "Deutsch",
		speech: "de-DE"
	},
	{
		code: "el",
		name: "Greek",
		nativeName: "Ελληνικά",
		speech: "el-GR"
	},
	{
		code: "he",
		name: "Hebrew",
		nativeName: "עברית",
		speech: "he-IL",
		rtl: true
	},
	{
		code: "hi",
		name: "Hindi",
		nativeName: "हिन्दी",
		speech: "hi-IN"
	},
	{
		code: "hu",
		name: "Hungarian",
		nativeName: "Magyar",
		speech: "hu-HU"
	},
	{
		code: "id",
		name: "Indonesian",
		nativeName: "Bahasa Indonesia",
		speech: "id-ID"
	},
	{
		code: "it",
		name: "Italian",
		nativeName: "Italiano",
		speech: "it-IT"
	},
	{
		code: "ja",
		name: "Japanese",
		nativeName: "日本語",
		speech: "ja-JP",
		unspaced: true
	},
	{
		code: "ko",
		name: "Korean",
		nativeName: "한국어",
		speech: "ko-KR"
	},
	{
		code: "la",
		name: "Latin",
		nativeName: "Latina",
		speech: "la"
	},
	{
		code: "nb",
		name: "Norwegian",
		nativeName: "Norsk",
		speech: "nb-NO",
		wiktionary: [
			"nb",
			"no",
			"nn"
		]
	},
	{
		code: "fa",
		name: "Persian",
		nativeName: "فارسی",
		speech: "fa-IR",
		rtl: true
	},
	{
		code: "pl",
		name: "Polish",
		nativeName: "Polski",
		speech: "pl-PL"
	},
	{
		code: "pt",
		name: "Portuguese",
		nativeName: "Português",
		speech: "pt-BR"
	},
	{
		code: "ro",
		name: "Romanian",
		nativeName: "Română",
		speech: "ro-RO"
	},
	{
		code: "ru",
		name: "Russian",
		nativeName: "Русский",
		speech: "ru-RU"
	},
	{
		code: "es",
		name: "Spanish",
		nativeName: "Español",
		speech: "es-ES"
	},
	{
		code: "sv",
		name: "Swedish",
		nativeName: "Svenska",
		speech: "sv-SE"
	},
	{
		code: "tr",
		name: "Turkish",
		nativeName: "Türkçe",
		speech: "tr-TR"
	},
	{
		code: "uk",
		name: "Ukrainian",
		nativeName: "Українська",
		speech: "uk-UA"
	},
	{
		code: "vi",
		name: "Vietnamese",
		nativeName: "Tiếng Việt",
		speech: "vi-VN"
	}
].map((l) => [l.code, l]));
// src/lib/text.ts
const segmenters = /* @__PURE__ */ new Map();
function segmenter(lang, granularity) {
	const key = `${lang}/${granularity}`;
	let found = segmenters.get(key);
	if (!found) {
		found = new Intl.Segmenter(lang, { granularity });
		segmenters.set(key, found);
	}
	return found;
}
/** The form under which a word is stored, so that "Perro" and "perro" are one word. */
function normalizeWord(word, lang) {
	return word.normalize("NFC").replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, "").replace(/[’ʼ＇]/g, "'").toLocaleLowerCase(lang);
}
const ELISION = {
	fr: /^(?:[cdjlmnst]|qu|jusqu|lorsqu|puisqu)['’](?=\p{L})/iu,
	it: /^\p{L}+['’](?=\p{L})/u,
	ca: /^(?:[dlmnst])['’](?=\p{L})/iu
};
function tokenize(text, lang) {
	const tokens = [];
	const push = (part) => {
		tokens.push({
			text: part,
			norm: /\p{L}/u.test(part) ? normalizeWord(part, lang) : null
		});
	};
	for (const { segment, isWordLike } of segmenter(lang, "word").segment(text)) {
		if (!isWordLike) {
			const last = tokens.at(-1);
			if (last && last.norm === null) last.text += segment;
			else tokens.push({
				text: segment,
				norm: null
			});
			continue;
		}
		const elided = ELISION[lang]?.exec(segment);
		if (elided) {
			push(elided[0]);
			push(segment.slice(elided[0].length));
		} else push(segment);
	}
	return tokens;
}
const ABBREVIATION = /(?:^|[\s(«"“])(?:sr|sra|srta|dr|dra|mr|mrs|ms|prof|st|mme|mlle|z\.\s?b|bzw|usw|nr|sig|ing|vs)\.\s*$/iu;
function splitSentences(paragraph, lang) {
	const out = [];
	for (const { segment } of segmenter(lang, "sentence").segment(paragraph)) {
		const last = out.at(-1);
		if (last !== void 0 && (ABBREVIATION.test(last) || !/[\p{L}\p{N}]/u.test(segment))) out[out.length - 1] = last + segment;
		else out.push(segment);
	}
	return out;
}
function cleanText(text) {
	return text.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n").trim();
}
/** Splits lesson text into paragraphs, sentences and tokens. Each line is a paragraph. */
function parseText(text, lang) {
	let index = 0;
	const paragraphs = [];
	for (const line of cleanText(text).split("\n")) {
		if (!line) continue;
		const sentences = splitSentences(line, lang).map((raw) => {
			const tokens = tokenize(raw, lang);
			return {
				index: index++,
				text: raw.trim(),
				tokens,
				words: tokens.reduce((n, t) => n + (t.norm ? 1 : 0), 0)
			};
		});
		paragraphs.push({
			index: paragraphs.length,
			sentences
		});
	}
	return paragraphs;
}
// src/lib/lesson.ts
function buildLesson(source, lang, extra = {}, now = Date.now()) {
	const text = cleanText(source.text);
	const vocab = /* @__PURE__ */ new Set();
	let words = 0;
	let sentences = 0;
	const paragraphs = parseText(text, lang);
	for (const paragraph of paragraphs) for (const sentence of paragraph.sentences) {
		sentences++;
		words += sentence.words;
		for (const token of sentence.tokens) if (token.norm) vocab.add(token.norm);
	}
	return {
		id: crypto.randomUUID(),
		lang,
		title: source.title.trim() || text.split("\n")[0]?.slice(0, 60) || "Untitled",
		text,
		course: "",
		order: 0,
		createdAt: now,
		updatedAt: now,
		openedAt: 0,
		position: 0,
		furthest: 0,
		finishedAt: 0,
		vocab: [...vocab],
		words,
		sentences,
		...source.cues?.length === paragraphs.length && { cues: source.cues },
		...source.translations && { translations: source.translations },
		...extra
	};
}
// src/sync/engine.ts
const STATE = "/state.json.gz";
const TEXTS = "/texts";
const ATTEMPTS = 6;
const pack = (value) => gzipSync(strToU8(JSON.stringify(value)));
function unpack(data) {
	try {
		return JSON.parse(strFromU8(gunzipSync(data)));
	} catch {
		throw new Error("The synced copy is damaged, so nothing on this device was changed.");
	}
}
const textPath = (hash) => `${TEXTS}/${hash}.json.gz`;
async function hashOf({ text, cues, translations }) {
	const source = JSON.stringify([
		text,
		cues ?? null,
		translations ?? null
	]);
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
const textOf = ({ text, cues, translations }) => ({
	text,
	...cues && { cues },
	...translations && { translations }
});
/** The same data always gives the same string, whatever order it was stored in. */
function fingerprint(state) {
	const sorted = (value) => {
		if (Array.isArray(value)) return value.map(sorted);
		if (typeof value !== "object" || value === null) return value;
		return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== void 0).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, sorted(v)]));
	};
	const byId = (items) => items.toSorted((a, b) => a.id < b.id ? -1 : 1);
	return JSON.stringify(sorted({
		lessons: byId(state.lessons),
		terms: byId(state.terms),
		activity: byId(state.activity),
		tombstones: byId(state.tombstones)
	}));
}
function parseState(data) {
	const state = unpack(data);
	const { terms, activity, tombstones } = parseBackup(JSON.stringify({
		...state,
		lessons: []
	}));
	if (!(Array.isArray(state.lessons) && state.lessons.every((l) => typeof l?.id === "string" && /^[0-9a-f]{64}$/.test(l.hash)))) throw new Error("The synced copy is damaged, so nothing on this device was changed.");
	return {
		app: "dogear",
		version: 1,
		lessons: state.lessons,
		terms,
		activity,
		tombstones
	};
}
async function outline(lesson) {
	const { text: _t, cues: _c, translations: _r, vocab: _v, words: _w, sentences: _s, ...rest } = lesson;
	return {
		...rest,
		hash: await hashOf(lesson)
	};
}
async function syncOnce(db, remote) {
	let received = false;
	for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
		const file = await remote.read(STATE);
		const theirs = file && parseState(file.data);
		/** Lessons whose text is missing remotely. They are passed on untouched. */
		const unreadable = [];
		if (theirs) {
			const mine = /* @__PURE__ */ new Map();
			await db.lessons.each((lesson) => {
				mine.set(lesson.id, {
					lesson,
					hash: ""
				});
			});
			for (const entry of mine.values()) entry.hash = await hashOf(entry.lesson);
			const graves = new Map((await db.tombstones.toArray()).map((t) => [t.id, t.at]));
			const lessons = [];
			for (const { hash, ...details } of theirs.lessons) {
				const local = mine.get(details.id);
				if (local?.hash === hash) {
					lessons.push({
						...local.lesson,
						...details
					});
					continue;
				}
				if (details.updatedAt <= (local?.lesson.updatedAt ?? -1) || details.updatedAt <= (graves.get(`lesson:${details.id}`) ?? -1)) continue;
				const stored = await remote.read(textPath(hash));
				if (!stored) {
					unreadable.push({
						hash,
						...details
					});
					continue;
				}
				const text = unpack(stored.data);
				if (await hashOf(text) !== hash) throw new Error("The synced copy is damaged, so nothing on this device was changed.");
				lessons.push(buildLesson({
					...text,
					title: details.title
				}, details.lang, details));
			}
			const merged = await mergeBackup(db, parseBackup(JSON.stringify({
				...theirs,
				exportedAt: 0,
				lessons
			})));
			received ||= merged.changed;
		}
		const { exportedAt: _, lessons, ...rest } = await createBackup(db);
		const outlines = await Promise.all(lessons.map(outline));
		const held = new Set(outlines.map((l) => l.id));
		const gone = new Set(rest.tombstones.map((t) => t.id));
		const ours = {
			...rest,
			lessons: [...outlines, ...unreadable.filter((l) => !held.has(l.id) && !gone.has(`lesson:${l.id}`))]
		};
		if (file && theirs && fingerprint(ours) === fingerprint(theirs)) return {
			received,
			version: file.version
		};
		const uploaded = new Set(theirs?.lessons.map((l) => l.hash));
		for (const [i, { hash }] of outlines.entries()) {
			if (uploaded.has(hash)) continue;
			await remote.put(textPath(hash), pack(textOf(lessons[i])));
			uploaded.add(hash);
		}
		const version = await remote.replace(STATE, pack(ours), file?.version ?? null);
		if (version) return {
			received,
			version
		};
	}
	throw new Error("Another device is syncing right now. This one will try again later.");
}
export { AppDatabase, buildLesson, syncOnce };

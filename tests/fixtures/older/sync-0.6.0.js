// @ts-nocheck
// Built with Rolldown from src/db.ts and src/sync/engine.ts of version 0.6.0. Not to be edited: it shows
// how the app that people already have treats what newer versions write.
import Dexie from "dexie";
import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
import { Rating as Rating$1 } from "ts-fsrs";
// src/db.ts
var AppDatabase = class extends Dexie {
	lessons;
	recordings;
	/** They stay out of backups and the synced state, since a video's place is different on each device. */
	videos;
	videoHandles;
	videoParts;
	terms;
	sentences;
	activity;
	/** What was deleted, so a merge doesn't bring it back. */
	tombstones;
	lookups;
	/** Downloaded dictionaries. They stay out of backups and sync, since each device can get its own. */
	dictionaries;
	dictionaryBlocks;
	/** These stay out of backups and sync too. */
	splitters;
	splitterData;
	splitLessons;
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
		this.version(4).stores({ sentences: "id, lang" });
		this.version(5).stores({ videoParts: "[copy+n], copy" });
		this.version(6).stores({
			splitters: "lang",
			splitterData: "lang",
			splitLessons: "lessonId"
		});
	}
};
new AppDatabase();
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
// src/lib/quotes.ts
const QUOTED = /^(?:と(?!ても|ころ|き|りあえず|にかく|もだち|なり|もに)|って|なんて|などと)/;
const EXCLAIMED = /^(?:と|って)(?:[、思言い聞叫答感考書]|いう)/;
const CLOSED = /[」』）]\s*$/;
/** A longer speech stays split, since a whole one is too much to read as one sentence. */
const LONGEST = 160;
/** How many quotes are still open at the end. */
function depth(text) {
	let open = 0;
	for (const c of text) if ("「『（".includes(c)) open++;
	else if ("」』）".includes(c)) open = Math.max(0, open - 1);
	return open;
}
/** A quote right after another one leaves its opening mark at the end of that one. */
function moveOpenings(pieces) {
	let opening = "";
	return pieces.map((piece, i) => {
		const text = opening + piece;
		opening = i + 1 < pieces.length ? /[「『（]+$/.exec(text)?.[0] ?? "" : "";
		return text.slice(0, text.length - opening.length);
	});
}
function joinQuotes(split) {
	const pieces = moveOpenings(split);
	const out = [];
	for (let i = 0; i < pieces.length; i++) {
		let text = pieces[i];
		if (depth(text) > 0) {
			let whole = text;
			let end = i;
			while (depth(whole) > 0 && whole.length <= LONGEST && end + 1 < pieces.length) whole += pieces[++end];
			const part = !/^\s*[「『（]/.test(text) || QUOTED.test(pieces[end + 1] ?? "");
			if (depth(whole) === 0 && whole.length <= LONGEST && part) {
				text = whole;
				i = end;
			}
		}
		const last = out.at(-1);
		if (last !== void 0 && last.length + text.length <= LONGEST && (CLOSED.test(last) ? QUOTED : /[！？!?]$/.test(last) ? EXCLAIMED : null)?.test(text)) out[out.length - 1] = last + text;
		else out.push(text);
	}
	return out;
}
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
/** Japanese sentences that were split properly, which takes too long to do on the spot. */
const prepared = /* @__PURE__ */ new Map();
function tokenize(text, lang) {
	return lang === "ja" && prepared.get(text) || splitRoughly(text, lang);
}
function splitRoughly(text, lang) {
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
	return lang === "ja" ? joinQuotes(out) : out;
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
// src/lib/bookmarks.ts
/** Both devices' bookmarks. For each place the latest change wins. */
function mergeBookmarks(a = [], b = []) {
	const latest = /* @__PURE__ */ new Map();
	for (const mark of [...a, ...b]) {
		const other = latest.get(mark.sentence);
		if (!other || mark.at > other.at || mark.at === other.at && mark.removed) latest.set(mark.sentence, mark);
	}
	return [...latest.values()].sort((x, y) => x.sentence - y.sentence);
}
// node_modules/ts-fsrs/dist/error.mjs
var FSRSError = class FSRSError extends Error {
	constructor(message = "FSRS Error") {
		super(message);
		this.name = "FSRSError";
		Error.captureStackTrace?.(this, FSRSError);
	}
};
var FSRSValidationError = class FSRSValidationError extends FSRSError {
	constructor(message) {
		super(message);
		this.name = "FSRSValidationError";
		Error.captureStackTrace?.(this, FSRSValidationError);
	}
};
// node_modules/ts-fsrs/dist/schema-utils-D3LyFZWY.mjs
function clamp(value, min, max) {
	return Math.min(Math.max(value, min), max);
}
function roundTo(num, decimals) {
	const factor = 10 ** decimals;
	return Math.round(num * factor) / factor;
}
function isObject$1(value) {
	return typeof value === "object" && value !== null;
}
function isNumberArray(value) {
	if (!Array.isArray(value)) return false;
	for (const item of value) if (typeof item !== "number" || !Number.isFinite(item)) return false;
	return true;
}
// node_modules/@open-spaced-repetition/srs-kit/dist/esm/schema-DqIdTp8W.js
function isObject(value) {
	return !!value && !Array.isArray(value) && typeof value === "object";
}
function isFiniteNumber(value) {
	return Number.isFinite(value);
}
Object.freeze(Object.create(null));
function defineSchema(validate) {
	return {
		"~standard": {
			version: 1,
			vendor: "@open-spaced-repetition/srs-kit",
			validate
		},
		parse(input) {
			const result = validate(input);
			if (result.issues) throw new SRSSchemaError(result.issues);
			return result.value;
		},
		safeParse(input) {
			const result = validate(input);
			if (result.issues) return {
				success: false,
				issues: result.issues
			};
			return {
				success: true,
				data: result.value
			};
		}
	};
}
var SRSSchemaError = class SRSSchemaError extends Error {
	issues;
	constructor(issues) {
		super(issues.map((issue) => issue.message).join("\n"));
		this.name = "SRSSchemaError";
		this.issues = issues;
		Error?.captureStackTrace?.(this, SRSSchemaError);
	}
};
// node_modules/@open-spaced-repetition/srs-kit/dist/esm/state-NPwq38gs.js
const Rating = Object.freeze({
	Manual: 0,
	Again: 1,
	Hard: 2,
	Good: 3,
	Easy: 4
});
Object.freeze([
	Rating.Manual,
	Rating.Again,
	Rating.Hard,
	Rating.Good,
	Rating.Easy
]);
Object.freeze([
	Rating.Again,
	Rating.Hard,
	Rating.Good,
	Rating.Easy
]);
const State = Object.freeze({
	New: 0,
	Learning: 1,
	Review: 2,
	Relearning: 3
});
Object.freeze([
	State.New,
	State.Learning,
	State.Review,
	State.Relearning
]);
// node_modules/@open-spaced-repetition/srs-kit/dist/esm/model/index.js
function defineModel(definition) {
	return definition;
}
// node_modules/ts-fsrs/dist/schema-BcQtDzN0.mjs
const FSRSMemoryStateSchema = defineSchema((value) => {
	if (isObject$1(value) && isFiniteNumber(value.stability) && isFiniteNumber(value.difficulty)) return { value: {
		stability: value.stability,
		difficulty: value.difficulty
	} };
	return { issues: [{ message: "Expected FSRS memory state" }] };
});
// node_modules/ts-fsrs/dist/constants-BFd8TK4z.mjs
const FSRS5_DECAY = .5;
Object.freeze({
	sMin: .01,
	sMax: 36500,
	dMin: 1,
	dMax: 10
});
Object.freeze([
	.40255,
	1.18385,
	3.173,
	15.69105,
	7.1949,
	.5345,
	1.4604,
	.0046,
	1.54575,
	.1192,
	1.01925,
	1.9395,
	.11,
	.29605,
	2.2698,
	.2315,
	2.9898,
	.51655,
	.6621
]);
// node_modules/ts-fsrs/dist/fsrs-6-CsW_0HyY.mjs
const FSRS6_DECAY = .1542;
const FSRS6_MODEL_BOUNDS = Object.freeze({
	sMin: .001,
	sMax: 36500,
	dMin: 1,
	dMax: 10
});
const FSRS6_DEFAULT_WEIGHTS = Object.freeze([
	.212,
	1.2931,
	2.3065,
	8.2956,
	6.4133,
	.8334,
	3.0194,
	.001,
	1.8722,
	.1666,
	.796,
	1.4835,
	.0614,
	.2629,
	1.6483,
	.6014,
	1.8729,
	.5425,
	.0912,
	.0658,
	FSRS6_DECAY
]);
const FSRS6ParameterBounds = (w17W18Ceiling, enableShortTerm = true) => [
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.dMin, FSRS6_MODEL_BOUNDS.dMax],
	[.001, 4],
	[.001, 4],
	[.001, .75],
	[0, 4.5],
	[0, .8],
	[.001, 3.5],
	[.001, 5],
	[.001, .25],
	[.001, .9],
	[0, 4],
	[0, 1],
	[1, 6],
	[0, w17W18Ceiling],
	[0, w17W18Ceiling],
	[enableShortTerm ? .01 : 0, .8],
	[.1, .8]
];
const clipFSRS6Parameters = (parameters, numRelearningSteps = 0, enableShortTerm = true) => {
	const clip = FSRS6ParameterBounds(2, enableShortTerm).slice(0, parameters.length);
	if (Math.max(0, numRelearningSteps) > 1 && parameters.length >= 19) {
		const w11 = clamp(parameters[11] || 0, clip[11][0], clip[11][1]);
		const w13 = clamp(parameters[13] || 0, clip[13][0], clip[13][1]);
		const w14 = clamp(parameters[14] || 0, clip[14][0], clip[14][1]);
		const value = -(Math.log(w11) + Math.log(Math.pow(2, w13) - 1) + w14 * .3) / numRelearningSteps;
		const w17W18Ceiling = clamp(roundTo(Math.sqrt(Math.max(value, 0)), 8), .01, 2);
		clip[17] = [clip[17][0], w17W18Ceiling];
		clip[18] = [clip[18][0], w17W18Ceiling];
	}
	return clip.map(([min, max], index) => clamp(parameters[index] || 0, min, max));
};
const checkFSRS6Parameters = (parameters, numRelearningSteps = 0, enableShortTerm = true) => {
	const clipped = clipFSRS6Parameters(Array.from(parameters), numRelearningSteps, enableShortTerm);
	if (!(parameters.length === FSRS6_DEFAULT_WEIGHTS.length && clipped.every((value, index) => value === parameters[index]))) throw new FSRSValidationError("Expected FSRS6 weights within model bounds.");
	return parameters;
};
const migrateFSRS6Parameters = (parameters) => {
	if (!Array.isArray(parameters) || parameters.length === 0) return [...FSRS6_DEFAULT_WEIGHTS];
	switch (parameters.length) {
		case 21: return Array.from(parameters);
		case 19: return Array.from(parameters).concat([0, FSRS5_DECAY]);
		case 17: {
			const weights = Array.from(parameters);
			weights[4] = +(weights[5] * 2 + weights[4]).toFixed(8);
			weights[5] = +(Math.log(weights[5] * 3 + 1) / 3).toFixed(8);
			weights[6] = +(weights[6] + .5).toFixed(8);
			return weights.concat([
				0,
				0,
				0,
				FSRS5_DECAY
			]);
		}
		default: throw new FSRSValidationError(`Invalid parameters length "${parameters.length}", expected 17, 19 or 21.`);
	}
};
const fsrs6ConfigSchema = defineSchema((value) => {
	if (isObject(value) && isNumberArray(value.weights) && typeof value.enableShortTerm === "boolean" && typeof value.numRelearningSteps === "number" && Number.isSafeInteger(value.numRelearningSteps) && value.numRelearningSteps >= 0) return { value: {
		weights: value.weights,
		enableShortTerm: value.enableShortTerm,
		numRelearningSteps: value.numRelearningSteps
	} };
	return { issues: [{ message: "Expected FSRS6 config" }] };
});
const computeDecayFactor = (decayOrParams) => {
	const decay = typeof decayOrParams === "number" ? -decayOrParams : -decayOrParams[20];
	return {
		decay,
		factor: roundTo(Math.exp(Math.pow(decay, -1) * Math.log(.9)) - 1, 8)
	};
};
/**
* @see https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm#fsrs-6
*/
var FSRS6Algorithm = class {
	weights;
	enableShortTerm;
	bounds;
	decayWeight = NaN;
	decay = 0;
	factor = 0;
	forgetting_curve;
	constructor(weights, enableShortTerm, bounds) {
		this.weights = weights;
		this.enableShortTerm = enableShortTerm;
		this.bounds = bounds;
		if (!Array.isArray(weights) || weights.length !== 21) throw new FSRSValidationError(`FSRS6Algorithm requires exactly 21 weights, but received ${weights?.length}`);
		this.forgetting_curve = (elapsed_days, stability) => {
			const { decay, factor } = this.getDecayFactor();
			return roundTo(Math.pow(1 + factor * elapsed_days / stability, decay), 8);
		};
	}
	getDecayFactor() {
		const decayWeight = this.weights[20];
		if (decayWeight !== this.decayWeight) {
			const { decay, factor } = computeDecayFactor(decayWeight);
			this.decayWeight = decayWeight;
			this.decay = decay;
			this.factor = factor;
		}
		return {
			decay: this.decay,
			factor: this.factor
		};
	}
	init_stability(g) {
		return clamp(this.weights[g - 1], this.bounds.sMin, this.bounds.sMax);
	}
	init_difficulty(g) {
		const w = this.weights;
		return roundTo(w[4] - Math.exp((g - 1) * w[5]) + 1, 8);
	}
	next_interval(s, desired_retention) {
		if (!Number.isFinite(desired_retention) || desired_retention <= 0 || desired_retention > 1) throw new FSRSValidationError("Desired retention rate should be in the range (0,1]");
		const { decay, factor } = this.getDecayFactor();
		return Math.max(Math.round(s / factor * (Math.pow(desired_retention, 1 / decay) - 1)), 1);
	}
	/**
	* @see https://github.com/open-spaced-repetition/fsrs4anki/issues/697
	*/
	linear_damping(delta_d, old_d) {
		return roundTo(delta_d * (10 - old_d) / 9, 8);
	}
	next_difficulty(d, g) {
		const delta_d = -this.weights[6] * (g - 3);
		const next_d = d + this.linear_damping(delta_d, d);
		return clamp(this.mean_reversion(this.init_difficulty(Rating.Easy), next_d), 1, 10);
	}
	mean_reversion(init, current) {
		const w = this.weights;
		return roundTo(w[7] * init + (1 - w[7]) * current, 8);
	}
	next_recall_stability(d, s, r, g) {
		const w = this.weights;
		const hard_penalty = Rating.Hard === g ? w[15] : 1;
		const easy_bound = Rating.Easy === g ? w[16] : 1;
		return roundTo(clamp(s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * hard_penalty * easy_bound), this.bounds.sMin, this.bounds.sMax), 8);
	}
	next_forget_stability(d, s, r) {
		const w = this.weights;
		return roundTo(clamp(w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]), this.bounds.sMin, this.bounds.sMax), 8);
	}
	next_short_term_stability(s, g) {
		const w = this.weights;
		const sinc = Math.pow(s, -w[19]) * Math.exp(w[17] * (g - 3 + w[18]));
		return roundTo(clamp(s * (g >= Rating.Hard ? Math.max(sinc, 1) : sinc), this.bounds.sMin, this.bounds.sMax), 8);
	}
	next_state(memory_state, t, g, r) {
		const { difficulty: d, stability: s } = memory_state ?? {
			difficulty: 0,
			stability: 0
		};
		if (t < 0) throw new FSRSValidationError(`Invalid delta_t "${t}"`);
		if (g < 0 || g > 4) throw new FSRSValidationError(`Invalid grade "${g}"`);
		if (g === Rating.Manual) return {
			difficulty: d,
			stability: s
		};
		const grade = g;
		if (d === 0 && s === 0) return {
			difficulty: clamp(this.init_difficulty(grade), 1, 10),
			stability: this.init_stability(grade)
		};
		if (d < 1 || s < this.bounds.sMin) throw new FSRSValidationError(`Invalid memory state { difficulty: ${d}, stability: ${s} }`);
		const w = this.weights;
		r = typeof r === "number" ? r : this.forgetting_curve(t, s);
		let new_s;
		if (t === 0 && this.enableShortTerm) new_s = this.next_short_term_stability(s, grade);
		else if (g === 1) {
			const s_after_fail = this.next_forget_stability(d, s, r);
			let [w_17, w_18] = [0, 0];
			if (this.enableShortTerm) {
				w_17 = w[17];
				w_18 = w[18];
			}
			new_s = clamp(roundTo(s / Math.exp(w_17 * w_18), 8), this.bounds.sMin, s_after_fail);
		} else new_s = this.next_recall_stability(d, s, r, grade);
		return {
			difficulty: this.next_difficulty(d, grade),
			stability: new_s
		};
	}
};
const createFSRS6Model = (config) => {
	const bounds = FSRS6_MODEL_BOUNDS;
	const algo = new FSRS6Algorithm(config.weights, config.enableShortTerm, FSRS6_MODEL_BOUNDS);
	const step = ({ memoryState, rating, elapsedDays, retrievability }) => {
		return algo.next_state(memoryState, elapsedDays, rating, retrievability);
	};
	const nextInterval = (memoryState, desiredRetention) => {
		return algo.next_interval(memoryState.stability, desiredRetention);
	};
	const forgettingCurve = (memoryState, elapsedDays) => {
		return algo.forgetting_curve(elapsedDays, memoryState.stability);
	};
	const forward = ({ history, initialState }) => {
		const states = [];
		let memoryState = initialState || null;
		for (const review of history) {
			memoryState = step({
				memoryState,
				rating: review.rating,
				elapsedDays: review.deltaT
			});
			states.push(memoryState);
		}
		return states;
	};
	return {
		config,
		bounds,
		algorithm: algo,
		step,
		nextInterval,
		forgettingCurve,
		forward
	};
};
// src/lib/memory.ts
const model = defineModel({
	name: "fsrs-6",
	schema: {
		config: fsrs6ConfigSchema,
		memoryState: FSRSMemoryStateSchema
	},
	defaultValue: { memoryState() {
		return {
			stability: 0,
			difficulty: 0
		};
	} },
	create({ config, migrate = true, clip = true, check = true, bypass = false }) {
		if (bypass) return createFSRS6Model(config);
		let weights = migrate ? migrateFSRS6Parameters(config.weights) : config.weights;
		if (clip && Array.isArray(weights)) weights = clipFSRS6Parameters(weights, config.numRelearningSteps, config.enableShortTerm);
		if (check) checkFSRS6Parameters(weights, config.numRelearningSteps, config.enableShortTerm);
		const $config = fsrs6ConfigSchema.parse({
			weights,
			enableShortTerm: config.enableShortTerm,
			numRelearningSteps: config.numRelearningSteps
		});
		return createFSRS6Model(Object.freeze($config));
	}
}).create({ config: {
	weights: [...FSRS6_DEFAULT_WEIGHTS],
	enableShortTerm: true,
	numRelearningSteps: 1
} });
Rating$1.Again, Rating$1.Hard, Rating$1.Good, Rating$1.Easy;
function isMemory(value) {
	const v = value;
	const number = (n) => typeof n === "number" && Number.isFinite(n);
	return typeof v === "object" && v !== null && [v.at, v.due].every(number) && (v.checked === void 0 || number(v.checked)) && number(v.stability) && v.stability >= model.bounds.sMin && number(v.difficulty) && v.difficulty >= 1 && v.difficulty <= 10;
}
// src/lib/terms.ts
function termId(lang, parts) {
	return `${lang}|${parts.join(" ")}`;
}
function isStatus(value) {
	return Number.isInteger(value) && value >= 0 && value <= 5;
}
// src/lib/sentences.ts
/**
* The same sentence saved on two devices is one card. The double bar keeps the id apart from
* those of words: older versions take every deletion they don't recognize for a word's.
*/
const sentenceId = (lang, text) => `${lang}||${text}`;
// src/lib/backup.ts
/** Recordings are left out, because they would make the file far too big to pass around. */
async function createBackup(db) {
	const tables = [
		db.lessons,
		db.terms,
		db.sentences,
		db.activity,
		db.tombstones
	];
	return db.transaction("r", tables, async () => ({
		app: "dogear",
		version: 1,
		exportedAt: Date.now(),
		lessons: await db.lessons.toArray(),
		terms: await db.terms.toArray(),
		sentences: await db.sentences.toArray(),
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
	].every(number) && strings(v.vocab) && (v.translations === void 0 || strings(v.translations)) && (v.bookmarks === void 0 || Array.isArray(v.bookmarks) && v.bookmarks.every((b) => number(b?.sentence) && number(b.at))) && (v.cues === void 0 || Array.isArray(v.cues) && v.cues.every((c) => number(c?.start) && number(c?.end))) && (v.videoSync === void 0 || number(v.videoSync?.at) && [
		true,
		false,
		null
	].includes(v.videoSync.on));
}
function isCard(v) {
	return text(v.meaning) && [
		v.createdAt,
		v.updatedAt,
		v.due
	].every(number) && isStatus(v.status) && (v.memory === void 0 || isMemory(v.memory));
}
function isSentence(v) {
	return !!v && text(v.lang) && text(v.text) && v.text !== "" && isCard(v) && v.id === sentenceId(v.lang, v.text);
}
function isTerm(v) {
	return !!v && [
		v.id,
		v.lang,
		v.text,
		v.note,
		v.context
	].every(text) && isCard(v) && strings(v.parts) && v.parts.length > 0 && v.id === termId(v.lang, v.parts);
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
		sentences: list(data.sentences ?? [], isSentence),
		activity: list(data.activity, isActivity),
		tombstones: list(data.tombstones, isTombstone)
	};
}
/**
* Two copies of one lesson. The latest change wins, except that opening a lesson,
* reading further or changing a bookmark on either device always counts.
*/
function mergeLesson(mine, theirs) {
	const merged = {
		...theirs.updatedAt > mine.updatedAt ? theirs : mine,
		createdAt: Math.min(mine.createdAt, theirs.createdAt),
		openedAt: Math.max(mine.openedAt, theirs.openedAt)
	};
	const choice = (theirs.videoSync?.at ?? 0) > (mine.videoSync?.at ?? 0) ? theirs.videoSync : mine.videoSync;
	if (choice) merged.videoSync = choice;
	if (mine.text === theirs.text) {
		merged.furthest = Math.max(mine.furthest, theirs.furthest);
		merged.finishedAt = Math.max(mine.finishedAt, theirs.finishedAt);
		if (mine.bookmarks || theirs.bookmarks) merged.bookmarks = mergeBookmarks(mine.bookmarks, theirs.bookmarks);
	}
	return merged;
}
function sameLesson(a, b) {
	return a.updatedAt === b.updatedAt && a.createdAt === b.createdAt && a.openedAt === b.openedAt && a.furthest === b.furthest && a.finishedAt === b.finishedAt && a.videoSync?.at === b.videoSync?.at && JSON.stringify(mergeBookmarks(a.bookmarks)) === JSON.stringify(mergeBookmarks(b.bookmarks));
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
		db.sentences
	];
	return db.transaction("rw", [
		...tables,
		db.activity,
		db.tombstones
	], async () => {
		const before = new Map((await db.tombstones.toArray()).map((t) => [t.id, t.at]));
		const graves = new Map(before);
		for (const t of backup.tombstones) if (t.at > (graves.get(t.id) ?? 0)) graves.set(t.id, t.at);
		const lessons = new Map((await db.lessons.toArray()).map((l) => [l.id, l]));
		const terms = new Map((await db.terms.toArray()).map((t) => [t.id, t]));
		const sentences = new Map((await db.sentences.toArray()).map((s) => [s.id, s]));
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
		const newSentences = newer(sentences, backup.sentences, "sentence");
		const newActivity = newer(activity, backup.activity, "activity");
		if (newLessons.length > 0) await db.lessons.bulkPut(newLessons);
		if (newTerms.length > 0) await db.terms.bulkPut(newTerms);
		if (newSentences.length > 0) await db.sentences.bulkPut(newSentences);
		if (newActivity.length > 0) await db.activity.bulkPut(newActivity);
		let changed = newLessons.length + newTerms.length + newSentences.length + newActivity.length > 0;
		for (const lesson of newLessons) lessons.set(lesson.id, lesson);
		for (const term of newTerms) terms.set(term.id, term);
		for (const sentence of newSentences) sentences.set(sentence.id, sentence);
		for (const [id, at] of graves) {
			const split = id.indexOf(":");
			const kind = id.slice(0, split);
			const key = id.slice(split + 1);
			const item = {
				lesson: lessons,
				term: terms,
				sentence: sentences
			}[kind]?.get(key);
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
				await (kind === "sentence" ? db.sentences : db.terms).delete(key);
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
			sentences: newSentences.length,
			changed
		};
	});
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
		sentences: byId(state.sentences),
		activity: byId(state.activity),
		tombstones: byId(state.tombstones)
	}));
}
function parseState(data) {
	const state = unpack(data);
	const { lessons: _, exportedAt: __, ...rest } = parseBackup(JSON.stringify({
		...state,
		lessons: []
	}));
	if (!(Array.isArray(state.lessons) && state.lessons.every((l) => typeof l?.id === "string" && /^[0-9a-f]{64}$/.test(l.hash)))) throw new Error("The synced copy is damaged, so nothing on this device was changed.");
	return {
		...rest,
		lessons: state.lessons
	};
}
async function outline(lesson) {
	const { text: _t, cues: _c, translations: _r, vocab: _v, words: _w, sentences: _s, split: _p, ...rest } = lesson;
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

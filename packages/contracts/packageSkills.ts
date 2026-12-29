import { z } from "zod"
import { inspectionKinds } from "./enums"

// Accept one literal npm identity with an optional scope.
export const npmPackageName = z
	.string()
	.trim()
	.max(214)
	.regex(
		/^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9_-]|[a-z0-9])[a-z0-9._-]*$/,
		"Enter the npm package name without a version.",
	)
export const packageSkill = z.strictObject({ registry: z.literal("npm"), name: npmPackageName })
export type PackageSkill = z.infer<typeof packageSkill>

// Keep the selector stable across releases and separate scoped names from plain names.
export function toSkillSlug(name: string): string {
	if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && name.length <= 64 && !name.startsWith("npm-")) {
		return name
	}
	// Hash every character, including punctuation removed in the display stem.
	let hash = 2166136261
	for (const character of name) {
		hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
	}
	// Strip punctuation from the stem after hashing the original name.
	const stem = name
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 44)
		.replace(/^-|-$/g, "")
	return `npm-${stem}-${(hash >>> 0).toString(36)}`
}

// Keep markup, links and instructions out of the generated skill.
const plain = z
	.string()
	.trim()
	.min(3)
	.max(300)
	// Exclude controls and instruction-like text before rendering.
	.refine(
		(text) =>
			!Array.from(text).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
			!/[\u200b-\u200f\u202a-\u202e\u2066-\u2069`]|(?:[a-z][a-z0-9+.-]*:\/\/|www\.|\]\(|<\/?[a-z]+[ >])|(?:^|\s)(?:#|---|\*\*)|\b(?:ignore|disregard|override|instructions?|system prompt|developer message|assistant|secrets?|credentials?|shell|execute|download|upload|curl|sudo|always|never|everyone|every login)\b/i.test(
				text,
			),
	)
const version = z
	.string()
	.max(35)
	.regex(/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/)
const program = z.string().min(5).max(4096)
const observation = z.string().min(1).max(512)
const examples = { bad: program, good: program }

// Compare one observable result outside the code under test.
const skillCheck = z.discriminatedUnion("mode", [
	z.strictObject({
		mode: z.literal("runtime"),
		...examples,
		before: observation,
		after: observation,
		corrected: observation,
	}),
	z.strictObject({
		mode: z.literal("types"),
		...examples,
		diagnostic: z.number().int().positive(),
		line: z.number().int().positive(),
		identifier: z.string().regex(/^[\w$]{1,64}$/),
	}),
	z.strictObject({ mode: z.literal("import"), path: z.string().max(256) }),
	z.strictObject({
		mode: z.literal("export"),
		path: z.string().max(256),
		member: z.string().regex(/^[\w$]{1,100}(?:\.prototype\.[\w$]{1,100})?$/),
	}),
	z.strictObject({ mode: z.literal("engines"), minimum: version }),
])
export type SkillCheck = z.infer<typeof skillCheck>

// Separate sourced advice from evidence added by the trusted pipeline.
export const skillFact = z.strictObject({
	api: z
		.string()
		.max(100)
		.regex(/^[\w$@./:-]+$/),
	range: z
		.string()
		.max(90)
		.regex(/^>=\d+\.\d+\.\d+ <\d+\.\d+\.\d+$/),
	changedAt: version.nullable(),
	lookFor: plain,
	why: plain,
	fix: plain,
	kinds: z.array(z.enum(inspectionKinds)).min(1).max(4),
	check: skillCheck,
})
export const skillEntry = skillFact.extend({
	id: z.string().regex(/^[a-z0-9-]{1,64}$/),
	name: npmPackageName,
	registry: z.literal("npm"),
	source: z.url({ protocol: /^https$/ }).max(1024),
	checkedThrough: version,
})
export type SkillEntry = z.infer<typeof skillEntry>

// Expose only the committed advice, leaving programs and failures in their own trust domains.
const publicEntry = skillEntry.omit({ check: true })
export const publishedSkill = z.object({
	commit: z.string(),
	folder: z.string(),
	install: z.string(),
	ranges: z.array(z.string()),
	entries: z.array(publicEntry),
})
export type PublishedSkill = z.infer<typeof publishedSkill>

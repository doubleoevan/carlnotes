import type { PublishedSkill } from "@carlnotes/contracts/packageSkills"
import { EMPTY_COMMENT_THREAD } from "@carlnotes/contracts/social"
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import type { TopicMemoriesPage } from "@carlnotes/contracts/topicMemories"

// Exercise distinct ranges and a long guide in Nightshift without reading a Topic or a registry.
const packageSkill = { registry: "npm", name: "zod" } as const
const zod4 = {
	...packageSkill,
	range: ">=4.0.0 <5.0.0",
	changedAt: "4.0.0",
	checkedThrough: "4.6.7",
	source: "https://zod.dev/v4/changelog",
	kinds: ["upgrades"],
} satisfies Partial<PublishedSkill["entries"][number]>

// Include both Zod releases in the same guide.
const zod3 = {
	...zod4,
	range: ">=3.22.0 <4.0.0",
	changedAt: "3.22.0",
	checkedThrough: "3.25.76",
	source: "https://github.com/colinhacks/zod/releases/tag/v3.22.0",
}

// Pair each change with its published range and source.
const entries = [
	{
		...zod4,
		id: "record",
		api: "z.record",
		lookFor: "A record schema that only specifies the value type.",
		why: "Zod 4 requires both a key schema and a value schema.",
		fix: "Pass z.string() as the first argument for string keys.",
	},
	{
		...zod4,
		id: "default",
		api: "z.default",
		lookFor: "A transform that processes a default value.",
		why: "A default now skips parsing when the input is undefined.",
		fix: "Use prefault to run the fallback value through the transform.",
	},
	{
		...zod4,
		id: "error",
		api: "ZodError",
		lookFor: "Code that reads the errors property after validation fails.",
		why: "The errors alias was removed.",
		fix: "Read the issues array instead.",
	},
	{
		...zod3,
		id: "pipe",
		api: "z.pipeline",
		lookFor: "A transformed value that needs another validation step.",
		why: "The input schema only checks the original value.",
		fix: "Pipe the result into a second schema.",
	},
]
const publishedSkill: PublishedSkill = {
	commit: "a".repeat(40),
	folder: "https://github.com/carlnotes/skills/tree/main/skills/zod",
	install: "bunx --bun skills add carlnotes/skills --skill zod",
	ranges: [zod4.range, zod3.range],
	entries,
}

// Use one publication for the web and native previews.
export const SKILL_STORY_TOPIC = { packageSkill, publishedSkill }

// Give the short Checkpoints count and the full Notebook title the same two saved notes.
export const SKILL_STORY_MEMORIES: TopicMemoriesPage = {
	canRate: false,
	pageCount: 1,
	items: [
		"Zod 4 requires both key and value schemas.",
		"Use prefault to parse a default before applying a transform.",
	].map((text, noteIndex) => ({
		id: `zod-note-${noteIndex}`,
		kind: "fact",
		text,
		firstScanAt: "2026-11-12T12:00:00.000Z",
		episodeNumber: null,
		note: null,
		rating: null,
	})),
}

// Keep Update visible without allowing a story to start a Scan.
export const SKILL_STORY_PAGE = toTestTopicResponse({
	...SKILL_STORY_TOPIC,
	name: "Zod",
	prompt: "Track Zod releases, breaking changes, and migration advice.",
	tags: ["typescript"],
	manualScansRemaining: 0,
	canEdit: false,
	canRate: false,
	// Show an empty discovery list beside the published guide and the saved notes.
	newCount: 0,
	findings: [],
	commentThread: EMPTY_COMMENT_THREAD,
	topicMemoryCount: SKILL_STORY_MEMORIES.items.length,
	canRateTopicMemories: false,
})

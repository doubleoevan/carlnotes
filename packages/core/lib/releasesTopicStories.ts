import type { FindingSkill } from "@carlnotes/contracts/findings"
import { toPodcastEpisodeSummaryFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import { EMPTY_COMMENT_THREAD } from "@carlnotes/contracts/social"
import { toTestTopicFinding, toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import type { IncompleteSkill } from "@carlnotes/contracts/topicPayloads"

/** The Skill of the vite Finding, with its newest podcast episode and an older podcast episode that has a film. */
export const VITE_STORY_SKILL: FindingSkill = {
	id: "skill-vite",
	name: "Vite: Releases & Upgrades",
	topicKind: "skill",
	packageSkill: { registry: "npm", name: "vite" },
	image: null,
	latestPodcastEpisode: toPodcastEpisodeSummaryFixture({
		id: "skill-vite-4",
		title: "Vite 8 in ten minutes",
		episodeNumber: 4,
	}),
	latestTopicVideoPodcastEpisode: toPodcastEpisodeSummaryFixture({
		id: "skill-vite-3",
		title: "What Rolldown changes",
		episodeNumber: 3,
		hasVideo: true,
	}),
}

/** The Releases Topic of the web and mobile stories. */
export const RELEASES_STORY_TOPIC = toTestTopicResponse({
	topicKind: "releases",
	name: "Open Source Releases",
	prompt: "New major versions of popular packages, and what breaks. Your coding agent may not know these yet.",
	tags: ["open source", "releases"],
	frequency: "weekly",
	scheduledDayOfWeek: "wednesday",
	scheduledTime: "09:00",
	maxTopicFindings: 20,
	sources: [
		{
			id: "package-registries",
			sourceKind: "unknown",
			summary: "package registries",
			value: "",
			status: "ready",
			error: null,
		},
	],

	// two packages, each with its version in the title and its maker's page as the link
	// only the first package has a Skill
	findings: [
		toTestTopicFinding({
			findingId: "release-vite",
			title: "vite 8.0.0",
			url: "https://vite.dev/guide/migration",
			source: "vite.dev",
			relevanceExplanation:
				"Vite 8 builds with Rolldown in place of Rollup and esbuild. Projects with custom Rollup options or plugins need changes.",
			skill: VITE_STORY_SKILL,
		}),
		toTestTopicFinding({
			findingId: "release-eslint",
			title: "eslint 10.0.0",
			url: "https://eslint.org/docs/latest/use/migrate-to-10.0.0",
			source: "eslint.org",
			relevanceExplanation:
				"ESLint 10 reads only the flat config file. Projects that still have an .eslintrc file stop linting until they move it.",
		}),
	],
	commentThread: EMPTY_COMMENT_THREAD,

	// a story starts no Scan and saves no rating
	manualScansRemaining: 0,
	canEdit: false,
	canRate: false,
	newCount: 0,
})

/** The same Releases Topic for an admin, who can rate its Findings and make a missing Skill. */
export const RELEASES_STORY_ADMIN_TOPIC = {
	...RELEASES_STORY_TOPIC,
	canRate: true,
	findings: RELEASES_STORY_TOPIC.findings.map((finding) => ({ ...finding, canMakeSkill: !finding.skill })),
}

/** The Skill of the eslint Finding, for an admin who leads no Team with TypeScript Skills. */
export const STORY_SKILL_WITHOUT_TEAM: IncompleteSkill = {
	skillDraft: {
		topicKind: "skill",
		name: "ESLint: Releases & Upgrades",
		prompt:
			"Follow ESLint (JavaScript / TypeScript package eslint): new releases, breaking changes and upgrade steps. Skip opinion pieces.",
		tags: ["eslint", "typescript"],
		sources: [
			{ sourceOption: "rss", value: "https://github.com/eslint/eslint/releases.atom" },
			{ sourceOption: "url", value: "https://eslint.org/docs/latest/use/migrate-to-10.0.0" },
		],
		team: null,
		packageSkill: { registry: "npm", name: "eslint" },
	},
	missingField: "team",
}

/** The same Skill with a Team, and with a package that the registry didn't confirm. */
export const STORY_SKILL_WITH_UNCONFIRMED_PACKAGE: IncompleteSkill = {
	skillDraft: {
		...STORY_SKILL_WITHOUT_TEAM.skillDraft,
		team: { teamId: "story-typescript-skills", name: "TypeScript Skills" },
	},
	missingField: "package",
}

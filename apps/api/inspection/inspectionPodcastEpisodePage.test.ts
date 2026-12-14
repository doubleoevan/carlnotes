// an inspection podcast episode's page fields: the repository line at the podcast episode's commit, the chapters that
// are actionable by each finding's status at the read, and what a signed-in user may do, which the visitors' shared
// copy never holds
import { afterEach, beforeEach, expect, test } from "bun:test"
import { join } from "node:path"
import type { InspectionFindingStatus } from "@carlnotes/contracts/inspectionFindings"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import type { topics } from "@carlnotes/db/schema/topics"
import { podcastEpisodeColumns } from "../podcast/podcastEpisodeRows"
import { loadInspectionPodcastEpisodePageFields } from "./inspectionPodcastEpisodePage"

// an inspection Topic of the owning team, and the same Topic as one that runs Scans
const INSPECTION_TOPIC = {
	id: "topic-1",
	ownerId: "owner-1",
	visibility: "public",
	teamId: "team-1",
	inspectionKind: "performance",
} as typeof topics.$inferSelect
const SCAN_TOPIC = { ...INSPECTION_TOPIC, inspectionKind: null } as typeof topics.$inferSelect

// the podcast episode's two finding chapters, at positions 1 and 2, and each finding's status at the read
const FINDING_CHAPTERS = [
	{ position: 1, inspectionFindingId: "finding-1" },
	{ position: 2, inspectionFindingId: "finding-2" },
]
let findingStatuses: Record<string, InspectionFindingStatus>

// the Inspection Repository's row with the commit of the podcast episode's Inspection, or none, and the line the read returns
let repositoryRows: unknown[][]
const REPOSITORY_LINE = {
	githubOwner: "carl",
	githubName: "carlnotes",
	commitSha: "08dcada0",
	commitSubject: "Load the cart once",
	inspectionStatus: null,
	pauseReason: null,
	failureReason: null,
}

// the queries each test sent
let sentQueryTexts: string[]

// owner-1 leads the owning team on Enterprise. subscriber-1 is on no team and on the free plan. both findings are open
beforeEach(() => {
	sentQueryTexts = []
	findingStatuses = { "finding-1": "open", "finding-2": "open" }
	repositoryRows = [["carl", "carlnotes", "08dcada0", toStoredText("Load the cart once")]]
	stubConnectionPool(({ text, values }) => {
		sentQueryTexts.push(text)

		// the Inspection Repository with the podcast episode's commit
		if (text.includes('from "topic_repositories"')) {
			return repositoryRows
		}

		// the finding chapters whose finding's status is one the query asks for
		if (text.includes('from "episode_chapters"')) {
			return FINDING_CHAPTERS.filter(({ inspectionFindingId }) =>
				values.includes(findingStatuses[inspectionFindingId]),
			).map(({ position }) => [position])
		}

		// the owning team's leader, and each user's access row
		if (text.includes('from "team_members"')) {
			return [["owner-1", "leader"]]
		}
		return values.includes("owner-1") ? [["user", "enterprise", null]] : [FREE_USER_ACCESS_ROW]
	})
})

// put the pool back
afterEach(() => {
	restoreConnectionPool()
})

// read the page fields for a user, null for a visitor
function readPageFields(userId: string | null): ReturnType<typeof loadInspectionPodcastEpisodePageFields> {
	return loadInspectionPodcastEpisodePageFields({ userId, topic: INSPECTION_TOPIC, podcastEpisodeId: "episode-1" })
}

test("the visitors' shared copy holds the actionable chapters and no permission field", async () => {
	expect(await readPageFields(null)).toEqual({
		inspectionRepository: REPOSITORY_LINE,
		actionableChapterPositions: [1, 2],
	})
})

test("the repository line holds the commit of the podcast episode's Inspection, and is null without a repository", async () => {
	// the commit comes through the podcast episode's own Inspection
	expect((await readPageFields(null)).inspectionRepository).toEqual(REPOSITORY_LINE)
	const repositoryQueryText = sentQueryTexts.find((text) => text.includes('from "topic_repositories"'))
	expect(repositoryQueryText).toMatch(/left join "episodes".*left join "inspections"/)

	// a Topic with no Inspection Repository has no line
	repositoryRows = []
	expect((await readPageFields(null)).inspectionRepository).toBeNull()
})

test("a signed-in user's read says what the user may do", async () => {
	// the owner may do both
	expect(await readPageFields("owner-1")).toEqual({
		canReadFixPrompts: true,
		canUpdateInspectionFindings: true,
		inspectionRepository: REPOSITORY_LINE,
		actionableChapterPositions: [1, 2],
	})

	// a subscriber on no team may do neither
	expect(await readPageFields("subscriber-1")).toMatchObject({
		canReadFixPrompts: false,
		canUpdateInspectionFindings: false,
	})
})

test("a chapter stops being actionable once its finding is marked fixed and is actionable again once reopened", async () => {
	// a member marks the first finding fixed
	findingStatuses["finding-1"] = "fixedUnverified"
	expect((await readPageFields("owner-1")).actionableChapterPositions).toEqual([2])

	// a later Inspection reopens it
	findingStatuses["finding-1"] = "reopened"
	expect((await readPageFields("owner-1")).actionableChapterPositions).toEqual([1, 2])
})

test("a Scan's podcast episode has no inspection fields and sends no query", async () => {
	const scanPageFields = await loadInspectionPodcastEpisodePageFields({
		userId: "owner-1",
		topic: SCAN_TOPIC,
		podcastEpisodeId: "episode-1",
	})
	expect(scanPageFields).toEqual({})
	expect(sentQueryTexts).toEqual([])
})

// no route returns the stored visuals, which hold the code stills' lines: the podcast episode's read selects other
// columns, and no module of the api names the column or selects every column of the podcast episodes
test("no api read returns an inspection's stored visuals", async () => {
	// the podcast episode's read
	expect(Object.keys(podcastEpisodeColumns)).not.toContain("inspectionVisuals")

	// every module the api serves from, which leaves out its tests and smokes
	const apiDirectory = join(import.meta.dir, "..")
	const modulePaths = [...new Bun.Glob("**/*.ts").scanSync(apiDirectory)].filter(
		(modulePath) => !/\.test\.ts$|\.smoke\.ts$|Smoke|TestFixtures/.test(modulePath),
	)

	// none names the column, or selects all of the podcast episodes' columns
	for (const modulePath of modulePaths) {
		const moduleText = await Bun.file(join(apiDirectory, modulePath)).text()
		expect(moduleText).not.toMatch(/inspectionVisuals|inspection_visuals|\.select\(\)\s*\.from\(podcastEpisodes\)/)
	}
})

// eleven Scans in a row of a Releases Topic on a database: which notes are written, which Findings stay and which go.
// the registries, the object storage and the models are stubs
import { afterAll, beforeAll, expect, spyOn } from "bun:test"
import { toSkillSlug } from "@carlnotes/contracts/packageSkills"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { packageSkills } from "@carlnotes/db/schema/packageSkills"
import { EMBED_DIMENSIONS, findings, resources, scans } from "@carlnotes/db/schema/scans"
import { reactions } from "@carlnotes/db/schema/social"
import { sources, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import * as store from "@carlnotes/db/store"
import * as models from "@carlnotes/models/models"
import { newBudget } from "@carlnotes/models/scanBudget"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { and, asc, desc, eq, getTableColumns, like } from "drizzle-orm"
import * as dashboardRebuild from "../dashboardRebuild"
import { ingestFromTopicSources } from "../ingest"
import { toResourceDiscovery } from "../ingest/ingester"
import { isIsolatedInspectionDatabase } from "../inspections/inspectionRecoveryFixtures"
import { isolatedDatabaseTest } from "../inspections/inspectionRecoveryTestFixtures"
import type { StubRepository } from "../inspections/packageRegistryTestFixtures"
import {
	restoreRegistries,
	type StubPackage,
	stubRegistries,
	toStubReleaseNotes,
} from "../majorReleases/majorReleaseTestFixtures"
import { reviewScan } from "./index"
import * as resourceScoring from "./resourceScoring"
import * as summarize from "./summarize"

// every row and every package of this test starts with this id
const testId = `releases-scans-${crypto.randomUUID()}`
const topicId = `${testId}-topic`

// 30 npm packages that qualify for 20 places. the first package is in the most repositories
const PACKAGE_COUNT = 30
const PLACE_COUNT = 20
const packageNames = Array.from({ length: PACKAGE_COUNT }, (_, i) => `${testId}-${String(i).padStart(2, "0")}`)

// the page on which one maker explains every major version
const SHARED_PAGE_URL = `https://${testId}.example/upgrading`

// what each package's maker has published until now, by version
type StubMaker = {
	packageReleaseByVersion: Record<string, { publishedAt: string; releaseNotesText: string }>
	repositoryCount: number
}
const stubMakerByPackageName = new Map<string, StubMaker>()

// what the stubs were asked for in one Scan: the first line of each page with a note, the texts that were embedded, and
// the titles in the recap
type ScanRecord = { notedPageTitles: string[]; embeddedTexts: string[]; recapFindingTitles: (string | null)[] | null }
let scanRecord: ScanRecord = { notedPageTitles: [], embeddedTexts: [], recapFindingTitles: null }

beforeAll(async () => {
	if (!isIsolatedInspectionDatabase) {
		return
	}
	const publishedAt = new Date(Date.now() - 60 * DAY_MS).toISOString()
	packageNames.forEach((packageName, i) => {
		const releaseNotesText = i === 2 ? `Read ${SHARED_PAGE_URL}` : toStubReleaseNotes(packageName)
		stubMakerByPackageName.set(packageName, {
			packageReleaseByVersion: { "2.0.0": { publishedAt, releaseNotesText } },
			repositoryCount: 300 - i,
		})
	})

	// insert the owner, and the Topic with its one Source
	const userEmail = `${testId}@example.com`
	await db
		.insert(users)
		.values({ id: testId, name: testId, email: userEmail, username: testId, usernameNormalized: testId })
	await db.insert(topics).values({
		...{ id: topicId, ownerId: testId, name: "Open Source Releases", visibility: "public" as const },
		...{ topicKind: "releases" as const, maxTopicFindings: PLACE_COUNT },
	})
	await db.insert(sources).values({ topicId, kind: "package_registries", config: {}, status: "ready" })
	stubStorageAndModels()
})

afterAll(async () => {
	if (isIsolatedInspectionDatabase) {
		await db.delete(users).where(eq(users.id, testId))
		await db.delete(resources).where(like(resources.url, `%${testId}%`))
		await db.delete(packageSkills).where(like(packageSkills.name, `${testId}%`))
	}
	restoreRegistries()
})

isolatedDatabaseTest(
	"eleven Scans keep the list full, and a Finding whose package has a Skill stays the same",
	async () => {
		const [skillPackageName = "", updatedPackageName = "", sharedPagePackageName = "", unsafePackageName = ""] =
			packageNames

		// 1. thirty packages qualify, and the first twenty get a note. all thirty pages are ready for a place
		const firstScanRecord = await runScan()
		const firstTwentyPackageNames = packageNames.slice(0, PLACE_COUNT)
		expect(await loadFindingPackageKeys()).toEqual(firstTwentyPackageNames)
		expect(firstScanRecord.notedPageTitles.toSorted()).toEqual(
			firstTwentyPackageNames.map((packageName) => `# ${packageName} 2.0.0`),
		)
		expect(firstScanRecord.recapFindingTitles).toHaveLength(PLACE_COUNT)
		expect(firstScanRecord.embeddedTexts).toHaveLength(PACKAGE_COUNT)

		// 2. the first package gets a Skill, and the next package takes the free place
		const findingBeforeSkill = await loadFinding(skillPackageName)
		await db.insert(reactions).values({ userId: testId, findingId: findingBeforeSkill.id, reactionType: "love" })
		await insertSkillTopic(skillPackageName)
		const secondScanRecord = await runScan()
		const twentyFirstPackageName = packageNames[PLACE_COUNT] ?? ""
		expect(await loadFindingPackageKeys()).toEqual(packageNames.slice(0, PLACE_COUNT + 1))
		expect(secondScanRecord.recapFindingTitles).toEqual([`${twentyFirstPackageName} 2.0.0`])

		// 3. a week without a new version calls no model
		expect(await runScan()).toEqual({ notedPageTitles: [], embeddedTexts: [], recapFindingTitles: null })

		// 4. the next major version of a package with a Skill changes nothing
		publishVersion({ packageName: skillPackageName, packageVersion: "3.0.0" })
		expect(await runScan()).toEqual({ notedPageTitles: [], embeddedTexts: [], recapFindingTitles: null })

		// 5. another package's next major version takes the place of the version before
		const findingOfVersion2 = await loadFinding(updatedPackageName)
		publishVersion({ packageName: updatedPackageName, packageVersion: "3.0.0" })
		const fifthScanRecord = await runScan()
		expect(fifthScanRecord.recapFindingTitles).toEqual([`${updatedPackageName} 3.0.0`])
		const findingOfVersion3 = await loadFinding(updatedPackageName)
		expect(findingOfVersion3.packageVersion).toBe("3.0.0")
		expect(findingOfVersion3.id).not.toBe(findingOfVersion2.id)

		// 6. a next major version on the same page starts without the rating of the version before
		const ratedFinding = await loadFinding(sharedPagePackageName)
		await db.update(findings).set({ rating: "up", ratedByUserId: testId }).where(eq(findings.id, ratedFinding.id))
		publishVersion({
			packageName: sharedPagePackageName,
			packageVersion: "3.0.0",
			releaseNotesText: `Read ${SHARED_PAGE_URL}`,
		})
		const sixthScanRecord = await runScan()
		const newerFinding = await loadFinding(sharedPagePackageName)
		expect(sixthScanRecord.recapFindingTitles).toEqual([`${sharedPagePackageName} 3.0.0`])
		expect(newerFinding).toMatchObject({
			id: ratedFinding.id,
			packageVersion: "3.0.0",
			rating: null,
			ratedByUserId: null,
		})
		expect(newerFinding.createdAt.getTime()).toBeGreaterThan(ratedFinding.createdAt.getTime())
		expect(newerFinding.foundScanId).not.toBe(ratedFinding.foundScanId)

		// 7. a maker's changed notes are unsafe, so the page loses its place to the next package
		publishVersion({
			packageName: unsafePackageName,
			packageVersion: "2.0.0",
			releaseNotesText: `UNSAFE. ${toStubReleaseNotes(unsafePackageName)}`,
		})
		const seventhScanRecord = await runScan()
		const packageKeysAfterUnsafePage = await loadFindingPackageKeys()
		expect(packageKeysAfterUnsafePage).toHaveLength(PLACE_COUNT + 1)
		expect(packageKeysAfterUnsafePage).not.toContain(unsafePackageName)
		expect(seventhScanRecord.recapFindingTitles).toEqual([`${packageNames[PLACE_COUNT + 1]} 2.0.0`])

		// 8 and 9. nothing changes while GitHub and then npm don't respond
		const consoleErrorSpy = spyOn(console, "error").mockImplementation(() => {})
		const consoleWarnSpy = spyOn(console, "warn").mockImplementation(() => {})
		quietErrorReports()
		expect(await runScan("api.github.com")).toEqual({
			notedPageTitles: [],
			embeddedTexts: [],
			recapFindingTitles: null,
		})
		expect(await runScan("registry.npmjs.org")).toEqual({
			notedPageTitles: [],
			embeddedTexts: [],
			recapFindingTitles: null,
		})
		expect(await loadFindingPackageKeys()).toEqual(packageKeysAfterUnsafePage)
		consoleErrorSpy.mockRestore()
		consoleWarnSpy.mockRestore()

		// 10. a second Skill leaves a place for one more package
		const secondSkillPackageName = packageNames[4] ?? ""
		await insertSkillTopic(secondSkillPackageName)
		expect((await runScan()).recapFindingTitles).toEqual([`${packageNames[PLACE_COUNT + 2]} 2.0.0`])
		expect(await loadFindingPackageKeys()).toHaveLength(PLACE_COUNT + 2)

		// 11. nothing has changed about the first Finding: its note, its dates, its order, its Scan and its reaction
		await runScan()
		expect(await loadFinding(skillPackageName)).toEqual(findingBeforeSkill)
		expect(await db.$count(reactions, eq(reactions.findingId, findingBeforeSkill.id))).toBe(1)
		expect(await db.$count(scans, eq(scans.topicId, topicId))).toBe(11)
	},
)

// a Scan as the worker runs it: the Source, then the review. one host can be down
async function runScan(silentHost?: string): Promise<ScanRecord> {
	scanRecord = { notedPageTitles: [], embeddedTexts: [], recapFindingTitles: null }
	stubMakerRegistries(silentHost)
	const [scanRow] = await db.insert(scans).values({ topicId, ownerId: testId }).returning()
	if (!scanRow) {
		throw new Error("The Scan was not saved")
	}

	// read the Source, then review its discoveries in the form that the worker passes on
	const scanBudget = newBudget()
	const { summary } = await ingestFromTopicSources({ topicId, budget: scanBudget, scanId: scanRow.id })
	expect(summary.problemSources.map(({ status }) => status)).toEqual(silentHost ? ["fallback"] : [])
	await reviewScan(scanRow, topicId, summary.resources.map(toResourceDiscovery), [], scanBudget)
	return scanRecord
}

// stub npm and GitHub with what the makers have published until now
function stubMakerRegistries(silentHost?: string): void {
	const stubPackageByName: Record<string, StubPackage> = {}
	const stubRepositoryByName: Record<string, StubRepository> = {}
	for (const [packageName, { packageReleaseByVersion, repositoryCount }] of stubMakerByPackageName) {
		const publishedAtEntries = Object.entries(packageReleaseByVersion).map(([packageVersion, { publishedAt }]) => [
			packageVersion,
			publishedAt,
		])
		stubPackageByName[packageName] = {
			...{
				publishedAtByVersion: Object.fromEntries(publishedAtEntries),
				repositoryName: `acme/${packageName}`,
				repositoryCount,
			},
		}
		stubRepositoryByName[`acme/${packageName}`] = {
			releases: Object.entries(packageReleaseByVersion).map(([packageVersion, { publishedAt, releaseNotesText }]) => ({
				...{ tagName: `v${packageVersion}`, publishedAt, body: releaseNotesText },
			})),
		}
	}

	// the page with a section for each version, the newest first
	const sharedPageVersions = Object.keys(
		stubMakerByPackageName.get(packageNames[2] ?? "")?.packageReleaseByVersion ?? {},
	).toReversed()
	const sharedPageText = sharedPageVersions
		.map((packageVersion) => `# Upgrading to ${packageVersion}\n\n${toStubReleaseNotes(`Version ${packageVersion}`)}`)
		.join("\n\n")
	stubRegistries(
		{ npm: stubPackageByName },
		{
			repositories: stubRepositoryByName,
			publicPagesByUrl: {
				[SHARED_PAGE_URL]: () => new Response(sharedPageText, { headers: { "Content-Type": "text/plain" } }),
			},
			toFailureResponse: (requestUrl) =>
				silentHost && requestUrl.includes(silentHost)
					? new Response("Service Unavailable", { status: 503 })
					: undefined,
		},
	)
}

function publishVersion({
	packageName,
	packageVersion,
	releaseNotesText = toStubReleaseNotes(packageName),
}: {
	packageName: string
	packageVersion: string
	releaseNotesText?: string
}): void {
	const stubMaker = stubMakerByPackageName.get(packageName)
	if (stubMaker) {
		const publishedAt =
			stubMaker.packageReleaseByVersion[packageVersion]?.publishedAt ?? new Date(Date.now() - DAY_MS).toISOString()
		stubMaker.packageReleaseByVersion[packageVersion] = { publishedAt, releaseNotesText }
	}
}

// insert a public Skill Topic that follows the package
async function insertSkillTopic(packageName: string): Promise<void> {
	const id = crypto.randomUUID()
	await db.insert(topics).values({
		...{ id, ownerId: testId, name: packageName, visibility: "public" as const, topicKind: "skill" as const },
		packageSkill: { registry: "npm", name: packageName },
	})
	await db.insert(packageSkills).values({ name: packageName, slug: toSkillSlug(packageName), topicId: id })
}

// the packages of the Topic's Findings in the order of the page
async function loadFindingPackageKeys(): Promise<(string | null)[]> {
	const findingRows = await db
		.select({ packageKey: findings.packageKey })
		.from(findings)
		.where(eq(findings.topicId, topicId))
		.orderBy(desc(findings.relevanceScore), asc(findings.createdAt))
	return findingRows.map(({ packageKey }) => packageKey)
}

// the one Finding about the package
async function loadFinding(packageName: string): Promise<typeof findings.$inferSelect> {
	const [findingRow, ...otherFindingRows] = await db
		.select(getTableColumns(findings))
		.from(findings)
		.where(and(eq(findings.topicId, topicId), eq(findings.packageKey, packageName)))

	// a later version never adds a second Finding
	if (!findingRow || otherFindingRows.length > 0) {
		throw new Error(`Expected one Finding about ${packageName}`)
	}
	return findingRow
}

// keep page bodies in memory, and record what the models are asked for
function stubStorageAndModels(): void {
	const storedPageBodyByKey = new Map<string, string>()
	spyOn(store, "uploadResourceContent").mockImplementation(async (resourceId, pageContent) => {
		storedPageBodyByKey.set(resourceId, pageContent)
		return { contentKey: resourceId, bytes: pageContent.length }
	})
	spyOn(store, "getResourceContent").mockImplementation(async (contentKey) => storedPageBodyByKey.get(contentKey) ?? "")
	spyOn(dashboardRebuild, "rebuildTopicDashboardsById").mockResolvedValue()

	// every text has the same vector, because no page of this Topic is measured
	const stubEmbedding = Array.from({ length: EMBED_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0))
	spyOn(models, "embedVector").mockResolvedValue(stubEmbedding)
	spyOn(models, "embedVectors").mockImplementation(async (embeddingTexts) => {
		scanRecord.embeddedTexts.push(...embeddingTexts)
		return embeddingTexts.map(() => stubEmbedding)
	})

	// return a random score, which must not change the order of the list
	spyOn(resourceScoring, "scoreResource").mockImplementation(async (resourceContent) => {
		const isUnsafePage = resourceContent.includes("UNSAFE")
		const [firstContentLine = ""] = resourceContent.split("\n")
		scanRecord.notedPageTitles.push(firstContentLine)
		return {
			score: Math.random(),
			isUnsafe: isUnsafePage,
			relevanceExplanation: isUnsafePage ? "" : `What breaks in ${firstContentLine}`,
		}
	})

	// the recap names the Findings that a Scan kept
	spyOn(summarize, "summarizeTopicScan").mockImplementation(async (_unusedContext, { keptFindings }) => {
		scanRecord.recapFindingTitles = keptFindings.map(({ title }) => title)
		return "A recap"
	})
}

// a package whose changes wait for their check, on a real database, with the publishing job over an in-memory
// repository. the integration tests of the publishing job share it
import { spyOn } from "bun:test"
import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { db } from "@carlnotes/db"
import { loadPublishedSkill } from "@carlnotes/db/packageSkills"
import {
	skillCoverageLines,
	skillEntries,
	skillEntryRevisions,
	skillExtractionCalls,
	skillExtractions,
	skillPublications,
} from "@carlnotes/db/schema/packageSkills"
import * as skillGithub from "@carlnotes/server/skillGithub"
import { and, eq, inArray, isNotNull } from "drizzle-orm"
import * as indexNow from "../indexNow"
import { toVersionRules } from "../inspections/packageVersions"
import * as proposeSkillEntries from "./proposeSkillEntries"
import type { SkillCheckResult } from "./publishSkillFolder"
import { skillDigest } from "./renderSkillFiles"
import * as skillCheckReport from "./skillCheckReport"
import * as skillGuideDiscovery from "./skillGuideDiscovery"
import { runWithGuideJob } from "./skillJobTestFixtures"
import * as skillPackageReleases from "./skillPackageReleases"
import * as skillReleaseFixes from "./skillReleaseFixes"
import { type CheckSkillEntry, createSkillRepositoryStandIn } from "./skillRepositoryStandIn"
import { publishSkills } from "./syncSkillPublications"

// the settings that let the job run. the stand-in needs no key
const publisherSettings = {
	SKILLS_REPOSITORY: "carlnotes/skills",
	SKILLS_GITHUB_APP_CLIENT_ID: "fixture",
	SKILLS_GITHUB_APP_PRIVATE_KEY: "unused",
}
const guideUrl = "https://github.com/acme/lib/blob/main/MIGRATION.md"
const { compareVersions } = toVersionRules("npm")

// the release before the changes, the 61 releases that have them, and the major that ends their range
const previousRelease = "3.9.0"
const firstRelease = "4.0.0"
const newestRelease = "4.60.0"
const nextMajor = "5.0.0"
const fixtureReleases = Array.from({ length: 61 }, (_, i) => `4.${i}.0`)

// what the job may wait for between two runs
const expectedBlockers = ["A check did not run", "Waiting for successful main verification"]

// the job's schedule starts a run every five minutes
const minutesBetweenRuns = 5

/** What the check finds for a program on a release. */
export type ProgramOutcome = (release: string) => SkillCheckResult["status"]

/** A program that fails on a release and on each one after it. */
export function failsFrom(firstFailedRelease: string): ProgramOutcome {
	return (release) => (compareVersions(release, firstFailedRelease) < 0 ? "passed" : "failed")
}

/** A program that gives no result on a release and on each one after it. */
export function givesNoResultFrom(firstReleaseWithoutResult: string): ProgramOutcome {
	return (release) => (compareVersions(release, firstReleaseWithoutResult) < 0 ? "passed" : "unrun")
}

// the changes that wait at the start, and the outcome of each program that does not pass, such as "third(1)". main's
// check can have another one, such as "third(1) on main"
type RunWithWaitingChangesOptions = { changes: string[]; outcomes: Record<string, ProgramOutcome> }

// the package's Topic and guide job, its releases and the repository
type PublicationFixture = {
	packageName: string
	topicId: string
	skillExtractionId: string
	releases: string[]
	repositoryStandIn: ReturnType<typeof createSkillRepositoryStandIn>
	addChange: (change: string, input?: number) => Promise<void>

	// run the job once, or until it has nothing left to do for a day. the second one returns what a reader sees after its
	// runs, without repeats
	runPublishingJob: (toleratedBlocker?: string) => Promise<typeof skillPublications.$inferSelect>
	runUntilIdle: (toleratedBlocker?: string) => Promise<string[]>

	// read how long the runs until the job was idle would take on its schedule, if each check ends before the next run
	readWaitedMinutes: () => number

	// read what a reader sees, with the end of a range that the next major does not end, and the state of a change's line
	readPublicChanges: () => Promise<string[]>
	readLine: (change: string, input?: number) => Promise<{ state: string; reason: string | null } | undefined>
}

/**
 * Runs a test on a package whose guide job found the given changes, and deletes the package after it.
 */
export async function runWithWaitingChanges(
	{ changes, outcomes }: RunWithWaitingChangesOptions,
	runTest: (fixture: PublicationFixture) => Promise<void>,
): Promise<void> {
	await runWithGuideJob(async ({ packageName, topicId, skillExtractionId }) => {
		const releases = [...fixtureReleases]
		const repositoryStandIn = createSkillRepositoryStandIn(toCheckSkillEntry(outcomes))
		stubPublicationSources({ packageName, releases, repositoryStandIn })

		// save the changes as the reading of the guide does, which then ends
		const addChange = (change: string, input = 1) =>
			insertWaitingChange({ packageName, skillExtractionId, change, input })
		for (const change of changes) {
			await addChange(change)
		}
		await db.update(skillExtractions).set({ doneAt: new Date() }).where(eq(skillExtractions.id, skillExtractionId))

		// bind the package to what the test does with it
		const runPublishingJob = (toleratedBlocker?: string) =>
			runPublishingJobOnce({ packageName, repositoryStandIn, toleratedBlocker })
		const readPublicChanges = () => readPublicSkillChanges(topicId, packageName)
		let waitedMinutes = 0
		try {
			await runTest({
				packageName,
				topicId,
				skillExtractionId,
				releases,
				repositoryStandIn,
				addChange,
				runPublishingJob,
				runUntilIdle: async (toleratedBlocker) => {
					const publicStates: string[] = []
					for (let runCount = 0; runCount < 60; runCount++) {
						const startedAt = Date.now()
						const { nextRun } = await runPublishingJob(toleratedBlocker)
						publicStates.push((await readPublicChanges()).join(", "))

						// a job without work runs again a day later
						const minutesUntilDue = (nextRun.getTime() - startedAt) / 60_000
						if (minutesUntilDue > 60) {
							return publicStates.filter((publicState, i) => publicState !== publicStates[i - 1])
						}

						// let each check end before the next run
						waitedMinutes += Math.max(1, Math.ceil(minutesUntilDue / minutesBetweenRuns)) * minutesBetweenRuns
						repositoryStandIn.finishChecks()
					}
					throw new Error("the job never became idle")
				},
				readWaitedMinutes: () => waitedMinutes,
				readPublicChanges,
				readLine: async (change, input = 1) => {
					const [line] = await db
						.select({ state: skillCoverageLines.state, reason: skillCoverageLines.reason })
						.from(skillCoverageLines)
						.where(eq(skillCoverageLines.sourceId, toSourceId(skillExtractionId, change, input)))
					return line
				},
			})
		} finally {
			const entryIds = db.select({ id: skillEntries.id }).from(skillEntries).where(eq(skillEntries.name, packageName))
			await db.delete(skillEntryRevisions).where(inArray(skillEntryRevisions.entryId, entryIds))
			await db.delete(skillEntries).where(eq(skillEntries.name, packageName))
		}
	})
}

/**
 * Gives each repair a program of the same change in other words, or none. Returns the reasons that the writer reads.
 */
export function stubSkillRepairs(packageName: string, repairedInput: number | null): string[] {
	const repairReasons: string[] = []
	spyOn(proposeSkillEntries, "prepareSkillProposals").mockImplementation(async (_section, repair) => {
		const line = repair?.line ?? ""
		let proposal: object = { line, proposal: null, reason: "Missing proposal for this change" }

		// a repaired change has other words, also around the same program
		if (repairedInput !== null) {
			const entry = { ...toSkillEntry(packageName, line, repairedInput), why: `Widget.${line} throws for this input` }
			proposal = { line, entry, proposal: entry }
		}

		// reserve and cost what a repair does on average
		return {
			hold: 0.34,
			send: async () => {
				repairReasons.push(repair?.reason ?? "")
				return { proposals: [proposal], cost: 0.04, empty: false, incomplete: false }
			},
		} as unknown as Awaited<ReturnType<typeof proposeSkillEntries.prepareSkillProposals>>
	})
	return repairReasons
}

// a change of the package. each input makes a program of its own
function toSkillEntry(packageName: string, change: string, input: number): SkillEntry {
	const api = `Widget.${change}`
	const toProgram = (value: number) =>
		`import { Widget } from '${packageName}'\nexport default async()=> ${api}(${value})`
	return {
		id: `${packageName.slice(-12)}-${change}`,
		name: packageName,
		registry: "npm",
		api,
		range: `>=${firstRelease} <${nextMajor}`,
		changedAt: firstRelease,
		checkedThrough: newestRelease,
		source: guideUrl,
		lookFor: `Calls to ${api}`,
		why: `${api} throws TypeError`,
		fix: `Narrow the input of ${api}`,
		kinds: ["upgrades"],
		check: {
			mode: "runtime",
			bad: toProgram(input),
			good: toProgram(0),
			before: "value:0",
			after: "error:TypeError",
			corrected: "value:0",
		},
	}
}

// check a change as the public repository does: on the release before it, on its first one and on its newest one
function toCheckSkillEntry(outcomes: Record<string, ProgramOutcome>): CheckSkillEntry {
	return ({ api, check, checkedThrough }, isMainCheck) => {
		const input = "bad" in check ? check.bad.match(/\((\d+)\)/)?.[1] : ""
		const program = `${api.replace("Widget.", "")}(${input})`
		const toOutcome = (isMainCheck && outcomes[`${program} on main`]) || outcomes[program] || (() => "passed")
		const versions = [...new Set([previousRelease, firstRelease, checkedThrough])]
		const statuses = versions.map((version) => (version === previousRelease ? "passed" : toOutcome(version)))

		// a release without a result leaves the whole change without one
		if (statuses.includes("unrun")) {
			return { status: "unrun", versions: [] }
		}
		if (!statuses.includes("failed")) {
			return { status: "passed", versions }
		}

		// a failure leaves what the check saw on each release
		const observations = versions.map((version, i) => ({
			version,
			bad: "value:0",
			good: "value:0",
			passed: statuses[i] === "passed",
		}))
		return { status: "failed", versions, at: versions[statuses.indexOf("failed")], observations }
	}
}

type StubPublicationSourcesOptions = Pick<PublicationFixture, "packageName" | "releases" | "repositoryStandIn">

// replace GitHub with the stand-in, and the registry with the fixture's releases
function stubPublicationSources({ packageName, releases, repositoryStandIn }: StubPublicationSourcesOptions): void {
	spyOn(skillPackageReleases, "readSkillPackage").mockImplementation(async () => {
		const versions = [previousRelease, ...releases].map((version) => [
			version,
			{ name: packageName, version, dist: { integrity: "sha512-fixture" } },
		])
		return {
			name: packageName,
			versions: Object.fromEntries(versions),
			"dist-tags": { latest: releases.at(-1) },
		} as unknown as skillPackageReleases.SkillPackageMetadata
	})

	// take each source as current, and each change as one that the release notes do not call a fix
	spyOn(skillGuideDiscovery, "readPublicRepositoryUrls").mockResolvedValue([])
	spyOn(skillGuideDiscovery, "isSkillGuideCurrent").mockReturnValue(true)
	spyOn(skillReleaseFixes, "excludeSkillReleaseFixes").mockImplementation(async (_metadata, entries) => entries)
	spyOn(skillGithub, "authorizeSkills").mockResolvedValue(repositoryStandIn.access)
	spyOn(skillCheckReport, "readSkillChecks").mockImplementation(repositoryStandIn.readSkillChecks)
	spyOn(indexNow, "notifyIndexNow").mockResolvedValue(undefined)
}

type InsertWaitingChangeOptions = { packageName: string; skillExtractionId: string; change: string; input: number }

// save a change with the line of the guide that lists it, and wake the publishing job. another input gives a change that
// waits already or is public a newer program
async function insertWaitingChange({
	packageName,
	skillExtractionId,
	change,
	input,
}: InsertWaitingChangeOptions): Promise<void> {
	const entry = toSkillEntry(packageName, change, input)
	const digest = skillDigest(entry)
	const source = { name: packageName, url: guideUrl, text: change, version: firstRelease, versions: fixtureReleases }

	// make this program the one that the next check runs
	await db
		.insert(skillEntries)
		.values({ id: entry.id, name: packageName, api: change, desired: digest })
		.onConflictDoUpdate({ target: skillEntries.id, set: { desired: digest } })
	await db.insert(skillEntryRevisions).values({ digest, entryId: entry.id, entry, evidence: skillDigest(source) })

	// keep the paid request that read the line
	const sourceId = toSourceId(skillExtractionId, change, input)
	await db
		.insert(skillExtractionCalls)
		.values({ id: sourceId, extractionId: skillExtractionId, source, hold: 0.4, cost: 0.05 })

	// the line waits for the check of its change
	await db
		.insert(skillCoverageLines)
		.values({ extractionId: skillExtractionId, sourceId, line: change, digest, state: "checking" })
	await db.insert(skillPublications).values({ name: packageName }).onConflictDoNothing()
}

function toSourceId(skillExtractionId: string, change: string, input: number): string {
	return `${skillExtractionId}:${change}(${input})`
}

type RunPublishingJobOnceOptions = Pick<PublicationFixture, "packageName" | "repositoryStandIn"> & {
	toleratedBlocker?: string
}

// run the job as its schedule does, whatever the time of its next run is. a reader never sees a change that main's check
// did not pass, and an unexpected blocker is an error that the job caught
async function runPublishingJobOnce({ packageName, repositoryStandIn, toleratedBlocker }: RunPublishingJobOnceOptions) {
	const publicationFilter = eq(skillPublications.name, packageName)
	await db
		.update(skillPublications)
		.set({ nextRun: new Date(0) })
		.where(publicationFilter)
	await publishSkills(publisherSettings, new AbortController().signal)

	// read what the run left
	const [publication] = await db.select().from(skillPublications).where(publicationFilter)
	if (!publication || (publication.blocker && ![...expectedBlockers, toleratedBlocker].includes(publication.blocker))) {
		throw new Error(`the job stopped: ${publication?.blocker}`)
	}

	// the job always knows the head of its own branch
	const branchHead = repositoryStandIn.repository.branches.get(`publish/${packageName}`)
	if (branchHead && !publication.head?.split(":").includes(branchHead)) {
		throw new Error("the job lost the head of its branch")
	}

	// compare what a reader sees with the checks of main
	const mainResults = repositoryStandIn.repository.checkRuns.flatMap(({ pr, results }) =>
		pr === null ? (results ?? []) : [],
	)
	const passedDigests = new Set(mainResults.filter(({ status }) => status === "passed").map(({ digest }) => digest))
	const publicEntries = await db
		.select({ digest: skillEntries.published })
		.from(skillEntries)
		.where(and(eq(skillEntries.name, packageName), isNotNull(skillEntries.published)))

	// a public change needs a pass there
	if (publicEntries.some(({ digest }) => !passedDigests.has(digest ?? ""))) {
		throw new Error("a change is public without its check on main")
	}
	return publication
}

async function readPublicSkillChanges(topicId: string, packageName: string): Promise<string[]> {
	const publishedSkill = await loadPublishedSkill(topicId, packageName)
	const publicChanges = (publishedSkill?.entries ?? []).map(({ api, range }) => {
		const rangeEnd = range.split(" ")[1]
		return `${api.replace("Widget.", "")}${rangeEnd === `<${nextMajor}` ? "" : ` ${rangeEnd}`}`
	})
	return publicChanges.sort()
}

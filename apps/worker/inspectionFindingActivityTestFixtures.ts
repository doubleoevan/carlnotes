// the finding activity integration tests' fixtures. they seed a Performance Inspection that an earlier replica started
// on a disposable database with every outside service stubbed, and plan the read of its Topic's next Inspection
import { expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import * as store from "@carlnotes/db/store"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import * as reservations from "@carlnotes/models/spendReservations"
import { hasReadFile, toReadFileTurn } from "@carlnotes/pipeline/inspections/findInspectionFindingsTestFixtures"
import {
	createStoredCheckpointStore,
	type InspectionCheckpoint,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { saveInspectionCommitPages } from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { publishRecoveredInspection } from "@carlnotes/pipeline/inspections/inspectionPublication"
import { pinInspectionReadSelection } from "@carlnotes/pipeline/inspections/inspectionReadBinding"
import { planInspectionRead } from "@carlnotes/pipeline/inspections/inspectionReadEvidence"
import { toInspectionCheckpointFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { withInspectionFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { INSPECTION_MAP_VERSION } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import * as installedReader from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { loadPinnedInspection } from "@carlnotes/pipeline/inspections/pinnedInspection"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { readTestMap, toTestReadEvidence } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { encryptPrivateText } from "@carlnotes/server/privateText"
import { MockActivityEnvironment } from "@temporalio/testing"
import { eq, sql } from "drizzle-orm"
import { findInspectionFindingsActivity } from "./inspectionFindingActivity"
import { recheckInspectionFindingsActivity } from "./workflows/runInspectionActivities"

// one file with work for several subjects and the policy key that the earlier replica wrote
const WORK_TEXT = [
	"function load() {",
	"  return db.query('select * from books')",
	"}",
	"export const app = new Hono().get('/books', () => load())",
].join("\n")
export const SNAPSHOT_FILES = new Map([["src/work1.ts", WORK_TEXT]])
export const EARLIER_POLICY_KEY = "1.6"
// the replies to the architecture read and to the guidance. the guidance schema asks for a confirmation
const GUIDANCE_REPLY = JSON.stringify({ confirmed: true, guidance: "Use pagination." })
const ARCHITECTURE_REPLY = JSON.stringify({
	components: [{ name: "api", role: "Serves books.", filePaths: ["src/work1.ts"] }],
	edges: [],
	groups: [{ name: "Requests", componentNames: ["api"] }],
	riskPlaces: [],
})
// what each stubbed turn costs at the stubbed prices: 100 input, 50 cached and 10 output tokens
export const STUB_TURN_DOLLARS = 100 * 0.000008 + 50 * 0.0000002 + 10 * 0.00004
export const EARLIER_COMMIT_SHA = "a".repeat(40)
// a snapshot whose work file changed since the earlier commit, beside a file that did not change
const CATALOG_TEXT = `export const catalog = "${"x".repeat(4000)}"`
export const CHANGED_SNAPSHOT_FILES = new Map([...SNAPSHOT_FILES, ["src/catalog.ts", CATALOG_TEXT]])
export const EARLIER_SNAPSHOT_FILES = new Map([
	["src/work1.ts", WORK_TEXT.replace("from books", "from authors")],
	["src/catalog.ts", CATALOG_TEXT],
])

// how a deploy leaves the Topic's read baseline: on the earlier map version, as a value that fails to decode, or usable
type BaselineLoss = "earlierMapVersion" | "undecodable" | "none"

type SeededInspection = {
	inspectionId: string
	topicId: string
	// runs the finding activity, the rechecks and the publication in order and returns the pass's ending
	finishInspection: () => Promise<string>
	// every request that the stubbed model was sent
	sentRequests: Record<string, unknown>[]
}

/**
 * Seeds a Performance Inspection that an earlier reader version started and stubs every outside service.
 */
export async function withSeededInspection(
	{
		readMode,
		checkpoint,
		snapshotFiles = SNAPSHOT_FILES,
		earlierFiles = SNAPSHOT_FILES,
		baselineLoss = "earlierMapVersion",
		baselineAiModelAlias = "fixture",
		isSelectionPinned = false,
	}: {
		readMode: "full" | "incremental"
		checkpoint?: InspectionCheckpoint
		snapshotFiles?: Map<string, string>
		// the files of the earlier commit, how a deploy leaves the baseline, the model that the baseline names,
		// and whether the first attempt pinned a selection
		earlierFiles?: Map<string, string>
		baselineLoss?: BaselineLoss
		baselineAiModelAlias?: string
		isSelectionPinned?: boolean
	},
	run: (seededInspection: SeededInspection) => Promise<void>,
): Promise<void> {
	await withInspectionFixture("performance", async (storedCheckpointOptions) => {
		// keep storage, reservations, GitHub and the model offline
		const { topicId, charge } = storedCheckpointOptions
		const { inspectionId } = charge
		const treeEntries = [...snapshotFiles].map(([filePath, fileText]) => ({ path: filePath, size: fileText.length }))
		spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
		spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("checkpoint lost"))
		spyOn(reservations, "replaceUserSpendReservation").mockResolvedValue(undefined)
		spyOn(aliases, "readInspectionAliasIdentity").mockResolvedValue("fixture")
		spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue({
			compareCommits: async () => ({ isAncestor: true, commitCount: 1 }),
			listTree: async () => treeEntries,
		} as unknown as RepositoryReader)

		// record each request and reply in the shape that the request's schema asks for
		const sentRequests: Record<string, unknown>[] = []
		stubInspectModel(async (modelRequest) => {
			sentRequests.push(modelRequest)
			// a session reads its file and then finishes
			if (modelRequest.tools && !hasReadFile(modelRequest)) {
				return toReadFileTurn("src/work1.ts")
			}
			if (modelRequest.tools) {
				return toStubTextTurn('{"riskPlaces": []}')
			}
			return toStubTextTurn(JSON.stringify(modelRequest).includes('"confirmed"') ? GUIDANCE_REPLY : ARCHITECTURE_REPLY)
		})

		// store the Topic's read baseline on a repository map of the earlier commit
		const storeReadBaseline = async (readBaseline: unknown): Promise<void> => {
			await db
				.update(inspectionRepositories)
				.set({ readBaseline, inspectedCommitSha: EARLIER_COMMIT_SHA })
				.where(eq(inspectionRepositories.topicId, topicId))
		}
		// the read evidence of the earlier commit, on a map of the version that the deploy left
		const toReadBaseline = (mapVersion: number): Record<string, unknown> => {
			const readEvidence = toTestReadEvidence(readTestMap(earlierFiles), EARLIER_COMMIT_SHA)
			const repositoryMap = { ...readEvidence.map, version: mapVersion }
			return { ...readEvidence, map: repositoryMap, alias: baselineAiModelAlias, policyKey: EARLIER_POLICY_KEY }
		}
		// pin the read that the owner confirmed and store the read's selection
		await db
			.update(inspections)
			.set({ stage: "finding", readMode, readAlias: "fixture", readEstimateCents: 2000, findingBudgetCents: 3000 })
			.where(eq(inspections.id, inspectionId))
		await saveInspectionCommitPages(await loadPinnedInspection(inspectionId), { snapshotFiles, treeEntries })

		// the first attempt planned against a baseline of the current map version and pinned its selection
		if (isSelectionPinned) {
			await storeReadBaseline(toReadBaseline(INSPECTION_MAP_VERSION))
			const pinnedInspection = await loadPinnedInspection(inspectionId)
			const firstReadPlan = await planInspectionRead({
				...pinnedInspection,
				reader: await installedReader.inspectionRepositoryReader(topicId),
				snapshotFiles,
				treeEntries,
				ownerFull: false,
			})
			await pinInspectionReadSelection(pinnedInspection, firstReadPlan)
		}
		// store the baseline as the deploy leaves it: on the earlier map version, undecodable or usable
		const undecodableBaseline = sql`${JSON.stringify(encryptPrivateText("not packed read evidence"))}::jsonb`
		const mapVersion = baselineLoss === "none" ? INSPECTION_MAP_VERSION : INSPECTION_MAP_VERSION - 1
		await storeReadBaseline(baselineLoss === "undecodable" ? undecodableBaseline : toReadBaseline(mapVersion))

		// the checkpoint that the earlier replica charged
		if (checkpoint) {
			await createStoredCheckpointStore(storedCheckpointOptions).write(checkpoint, checkpoint.pass.spentDollars)
		}

		// finish the Inspection through the activities that the workflow schedules again
		const finishInspection = async (): Promise<string> => {
			const activityInput = { inspectionId, reservedCents: 6000, isDurable: true }
			const inspectionContext = { releases: [], pages: [], costDollars: 0 }
			const passEnding = await inspectionAttempt.run(
				{ durable: true, metrics: {}, rates: {}, deadline: Infinity },
				async () => {
					const activityEnvironment = new MockActivityEnvironment()
					const activityPassEnding = await activityEnvironment.run<[], string, () => Promise<string>>(async () => {
						const findInspectionFindingsResult = await findInspectionFindingsActivity({
							...activityInput,
							context: inspectionContext,
						})
						return typeof findInspectionFindingsResult === "string"
							? findInspectionFindingsResult
							: findInspectionFindingsResult.ending
					})
					await new MockActivityEnvironment().run(recheckInspectionFindingsActivity, activityInput)
					return activityPassEnding
				},
			)
			expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
			return passEnding
		}
		await run({ inspectionId, topicId, finishInspection, sentRequests })
	})
}

// a pass that finished its first subject with one verified finding for a dollar
export function toEarlierCheckpoint(): InspectionCheckpoint {
	const earlierCheckpoint = toInspectionCheckpointFixture("performance", 1)
	earlierCheckpoint.pass.subjectIndex = 1
	earlierCheckpoint.pass.usage.policyKey = EARLIER_POLICY_KEY
	earlierCheckpoint.pass.usage.policyVersion = 1
	return earlierCheckpoint
}

// the Topic's read baseline and its inspected commit
export async function loadInspectionRepositoryBaseline(
	topicId: string,
): Promise<{ inspectedCommitSha: string | null; readBaseline: unknown }> {
	const [repositoryRow] = await db
		.select({
			inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
			readBaseline: inspectionRepositories.readBaseline,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	if (!repositoryRow) {
		throw new Error("Missing inspection repository")
	}
	return repositoryRow
}

// the read that the Topic's next Inspection would make at a later commit
export async function planNextRead(
	topicId: string,
	snapshotFiles: Map<string, string> = SNAPSHOT_FILES,
): ReturnType<typeof planInspectionRead> {
	return planInspectionRead({
		topicId,
		inspectionKind: "performance",
		inspectionPayer: "platform",
		commitSha: "c".repeat(40),
		modulePaths: null,
		repository: { githubOwner: "sample", githubName: "fixture" },
		reader: await installedReader.inspectionRepositoryReader(topicId),
		snapshotFiles,
		ownerFull: false,
		onUnread: () => {},
	})
}

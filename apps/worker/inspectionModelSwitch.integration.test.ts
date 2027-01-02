// checks a model switch on a disposable database.
// an incremental read on a new model keeps an unchanged file's findings, doesn't send the file and stores a baseline
import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { currentGuidanceEvidence } from "@carlnotes/pipeline/inspections/inspectionGuidanceEvidence"
import {
	isIsolatedInspectionDatabase,
	loadInspectionRow,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { toTestSnapshotEvidence } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { asc, eq } from "drizzle-orm"
import {
	CHANGED_SNAPSHOT_FILES,
	EARLIER_COMMIT_SHA,
	EARLIER_SNAPSHOT_FILES,
	withSeededInspection,
} from "./inspectionFindingActivityTestFixtures"

setUpInspectionRecoveryTests()

// an unchanged file in another folder than the changed file, with a finding of the earlier model
const CATALOG_FILE_PATH = "web/catalog.ts"
const CATALOG_FILES = new Map([[CATALOG_FILE_PATH, `export const catalog = "${"x".repeat(4000)}"`]])
const CATALOG_INSPECTION_FINDING = {
	filePath: CATALOG_FILE_PATH,
	symbolName: "catalog",
	findingType: "unboundedQuery",
	startLine: 1,
	endLine: 1,
	focusLine: 1,
	mechanism: "Loads the whole catalog.",
	fix: "Use pagination",
	fixGuidance: "Add a page limit",
	impact: "high",
	lastSeenCommitSha: EARLIER_COMMIT_SHA,
	symbolLinesHash: "hash",
} as const

test.skipIf(!isIsolatedInspectionDatabase)(
	"an incremental read on a new model keeps the findings of an unchanged file and their statuses",
	async () => {
		const snapshotFiles = new Map([...CHANGED_SNAPSHOT_FILES, ...CATALOG_FILES])
		const seedOptions = {
			readMode: "incremental" as const,
			snapshotFiles,
			earlierFiles: new Map([...EARLIER_SNAPSHOT_FILES, ...CATALOG_FILES]),
			baselineLoss: "none" as const,
			baselineAiModelAlias: "earlier model",
		}
		await withSeededInspection(seedOptions, async ({ inspectionId, topicId, finishInspection, sentRequests }) => {
			// store one finding for each status that the read has to keep
			const inspectionFindingStatuses = ["dismissed", "fixed", "open", "reopened"] as const
			const { digest } = currentGuidanceEvidence(toTestSnapshotEvidence(snapshotFiles), CATALOG_INSPECTION_FINDING)
			await db.insert(inspectionFindings).values(
				inspectionFindingStatuses.map((inspectionFindingStatus) => ({
					...CATALOG_INSPECTION_FINDING,
					topicId,
					status: inspectionFindingStatus,
					fingerprint: inspectionFindingStatus,
					evidenceDigest: digest,
					issueDismissalReason: inspectionFindingStatus === "dismissed" ? ("wontFix" as const) : null,
				})),
			)

			// expect two turns about the changed file, one about the architecture, and no recheck
			expect(await finishInspection()).toBe("finished")
			const finderRequests = sentRequests.filter((modelRequest) => modelRequest.tools)
			expect(finderRequests).toHaveLength(2)
			expect(JSON.stringify(finderRequests)).not.toContain(CATALOG_FILE_PATH)
			expect(sentRequests).toHaveLength(3)
			const inspectionRow = await loadInspectionRow(inspectionId)
			expect(inspectionRow).toMatchObject({ status: "succeeded", readMode: "incremental", readReasons: [] })

			// expect every finding to keep its status
			const storedInspectionFindings = await db
				.select({ fingerprint: inspectionFindings.fingerprint, status: inspectionFindings.status })
				.from(inspectionFindings)
				.where(eq(inspectionFindings.topicId, topicId))
				.orderBy(asc(inspectionFindings.fingerprint))
			expect(storedInspectionFindings).toEqual(
				inspectionFindingStatuses.map((inspectionFindingStatus) => ({
					fingerprint: inspectionFindingStatus,
					status: inspectionFindingStatus,
				})),
			)

			// the stored baseline names this read's model, and the files that only the earlier model read
			const [inspectionRepositoryRow] = await db
				.select({ readBaseline: inspectionRepositories.readBaseline })
				.from(inspectionRepositories)
				.where(eq(inspectionRepositories.topicId, topicId))
			expect(inspectionRepositoryRow?.readBaseline).toMatchObject({
				alias: "fixture",
				pathsByEarlierModel: { "earlier model": ["src/catalog.ts", CATALOG_FILE_PATH] },
			})
		})
	},
)

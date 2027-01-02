// the field notes call on a disposable database gives the model the day that the owners last dismissed each finding
import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionFindingEvents, inspectionFindings } from "@carlnotes/db/schema/inspections"
import type { InspectionCheckpoint } from "./inspectionCheckpoint"
import * as inspectionCost from "./inspectionCost"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { INSPECTION_FIXTURE_COMMIT_SHA, isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import * as inspectionStages from "./inspectionStages"
import { toPinnedInspection } from "./pinnedInspectionTestFixtures"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { updateInspectionFieldNotes } from "./updateInspectionFieldNotes"

setUpInspectionRecoveryTests()

// a checkpoint with money left for the field notes call
const INSPECTION_CHECKPOINT = {
	pass: {},
	architecture: { read: EMPTY_ARCHITECTURE, dollars: 0, sharedLimitDollars: 2 },
	rechecks: null,
} as unknown as InspectionCheckpoint

test.skipIf(!isIsolatedInspectionDatabase)(
	"the field notes prompt shows the day that each finding was last dismissed",
	async () => {
		await withInspectionFixture("performance", async ({ topicId, charge: { inspectionId, billedUserId: ownerId } }) => {
			// save one finding dismissed twice, one dismissed once, and one with only a reopened event
			const commitSha = INSPECTION_FIXTURE_COMMIT_SHA
			const symbolLocation = {
				startLine: 1,
				endLine: 9,
				focusLine: 1,
				lastSeenCommitSha: commitSha,
				symbolLinesHash: "hash",
			}
			const inspectionFindingRows = await db
				.insert(inspectionFindings)
				.values(
					["dismissedTwice", "dismissedOnce", "onlyReopened"].map((symbolName) => ({
						...symbolLocation,
						topicId,
						symbolName,
						fingerprint: symbolName,
						findingType: "unboundedQuery" as const,
						filePath: "src/orders.ts",
						mechanism: "Loads every order.",
						fix: "Use pagination",
						impact: "high" as const,
						status: "dismissed" as const,
						issueDismissalReason: "wontFix" as const,
					})),
				)
				.returning({ id: inspectionFindings.id, symbolName: inspectionFindings.symbolName })
			const inspectionFindingIdBySymbolName = new Map(
				inspectionFindingRows.map((inspectionFindingRow) => [inspectionFindingRow.symbolName, inspectionFindingRow.id]),
			)

			// save when each one was dismissed or reopened
			const inspectionFindingEventDays = [
				{ symbolName: "dismissedTwice", kind: "dismissed", eventDay: "2026-12-01" },
				{ symbolName: "dismissedTwice", kind: "reopened", eventDay: "2026-12-05" },
				{ symbolName: "dismissedTwice", kind: "dismissed", eventDay: "2026-12-07" },
				{ symbolName: "dismissedOnce", kind: "dismissed", eventDay: "2026-12-03" },
				{ symbolName: "onlyReopened", kind: "reopened", eventDay: "2026-12-04" },
			] as const
			await db.insert(inspectionFindingEvents).values(
				inspectionFindingEventDays.map(({ symbolName, kind, eventDay }) => ({
					kind,
					commitSha,
					inspectionFindingId: inspectionFindingIdBySymbolName.get(symbolName) as string,
					createdAt: new Date(`${eventDay}T10:00:00Z`),
				})),
			)

			// run the step over the saved findings, with a model that records its request
			spyOn(inspectionStages, "loadPinnedInspection").mockResolvedValue({
				...toPinnedInspection({ inspectionKind: "performance" }),
				topicId,
				billedUserId: ownerId,
			})
			spyOn(inspectionStages, "toPinnedCheckpointStore").mockReturnValue({
				read: async () => INSPECTION_CHECKPOINT,
				write: async () => undefined,
			} as never)
			spyOn(inspectionCost, "chargeInspection").mockResolvedValue(undefined)
			let modelRequestText = ""
			stubInspectModel(async (modelRequest) => {
				modelRequestText = JSON.stringify(modelRequest)
				return toStubTextTurn(JSON.stringify({ addedFieldNotes: [], outdatedFieldNoteIds: [] }))
			})
			await updateInspectionFieldNotes({ inspectionId, reservedCents: 2000 })

			// each line has its own finding's newest dismissal, and none without a dismissed event
			expect(modelRequestText).toContain("dismissedTwice at src/orders.ts, dismissed as won't fix on 2026-12-07:")
			expect(modelRequestText).toContain("dismissedOnce at src/orders.ts, dismissed as won't fix on 2026-12-03:")
			expect(modelRequestText).toContain("onlyReopened at src/orders.ts, dismissed as won't fix: ")
		})
	},
)

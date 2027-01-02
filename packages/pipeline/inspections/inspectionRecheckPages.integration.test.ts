import { expect, test } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { eq } from "drizzle-orm"
import { toRecheckedFindings } from "./inspectionCheckOrder"
import { toReport } from "./inspectionFindingChangeTestFixtures"
import { loadRecheckCandidates, recheckPages } from "./inspectionRecheckPages"
import { INSPECTION_FIXTURE_COMMIT_SHA, isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"match all pages before checking marked fixes and reject a changed detail page",
	async () => {
		await withInspectionFixture("performance", async ({ topicId }) => {
			// Give all pages the same creation time and put a marked fix on the last page.
			const createdAt = new Date()
			const rows = Array.from({ length: 202 }, (_, index) => ({
				...toReport({ symbolName: `Api.listOrders${index}` }),
				topicId,
				createdAt,
				id: `${topicId}-${String(index).padStart(3, "0")}`,
				status: index === 201 ? ("fixedUnverified" as const) : ("open" as const),
				symbolLinesHash: "old",
				lastSeenCommitSha: INSPECTION_FIXTURE_COMMIT_SHA,
				fixGuidance: "old guidance",
				qualityEvidence: index === 105 ? { sites: [{ path: "api/caller.ts", line: 1 }] } : undefined,
			}))
			await db.insert(inspectionFindings).values(rows)
			// Resolve a shorter name across the page boundary and retain only matching fields.
			const reports = [toReport({ symbolName: "listOrders101" })]
			const storedFindings = await loadRecheckCandidates({
				topicId,
				inspectionKind: "performance",
				reports,
				changedPaths: new Set(["api/caller.ts"]),
			})
			expect(storedFindings).toHaveLength(202)
			expect(storedFindings[0]).not.toHaveProperty("fixGuidance")
			expect(storedFindings[105]).not.toHaveProperty("qualityEvidence")
			expect(storedFindings[105]).not.toHaveProperty("symbolLinesHash")

			// Prioritize an earlier missed check over a changed caller across page boundaries.
			const missedFindingId = `${topicId}-199`
			const order = toRecheckedFindings({
				storedFindings,
				reports,
				results: {},
				unverifiedFindingIds: new Set([missedFindingId]),
			})
			expect(order).toHaveLength(201)
			expect(order[0]?.status).toBe("fixedUnverified")
			expect(order[1]?.id).toBe(missedFindingId)
			expect(order[2]?.id).toBe(rows[105]?.id)
			// Read the first two pages in priority order and leave a changed last row for a retry.
			const pages = recheckPages(order)
			const first = await pages.next()
			expect(first.value).toHaveLength(100)
			expect(first.value?.[0]?.fixGuidance).toBe("old guidance")
			expect(first.value?.[2]?.symbolLinesHash).toBe("old")
			expect((await pages.next()).value).toHaveLength(100)
			// Simulate a concurrent change before the final page loads.
			await db
				.update(inspectionFindings)
				.set({ updatedAt: new Date(0) })
				.where(eq(inspectionFindings.topicId, topicId))
			await expect(pages.next()).rejects.toThrow("Recheck finding changed")
		})
	},
)

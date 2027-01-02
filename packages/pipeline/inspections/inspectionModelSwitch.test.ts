// the model switch tests. the saved model reads the next Inspection, and a change of the model alone causes no full
// read. a running read ends on the model that it started with
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { type InspectionKind, inspectionModels, type ReleasedInspectionModel } from "@carlnotes/contracts/enums"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as aliases from "@carlnotes/models/inspectionModelAliases"
import { encryptPrivateText } from "@carlnotes/server/privateText"
import * as skillReviews from "./estimateSkillReviews"
import {
	INSPECTION_MODEL_PAIRS,
	type PlanCommitReadOptions,
	planCommitRead,
	READ_STARTED_AT,
	stageReadEvidence,
	stubModelIdentities,
	toModelIdentity,
} from "./inspectionModelSwitchTestFixtures"
import { pinInspectionRead } from "./inspectionReadBinding"
import { customerModelIdentity } from "./inspectionReadEvidence"
import type { InspectionReadEvidence } from "./inspectionReadHistory"
import { stubPreviewedRepository } from "./inspectionReadPlanTestFixtures"
import { previewInspectionReadHere } from "./inspectionReadPreview"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import * as inspectionSourceReader from "./inspectionSourceReader"
import type { PinnedInspectionRow } from "./pinnedInspection"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { TEST_PINNED_READ } from "./sourceReadTestFixtures"

// read the source of each commit once for each kind, because the model changes nothing in that read
const { readInspectionSource } = inspectionSourceReader
const sourceReads = new Map<string, InspectionSourceRead>()
beforeEach(() => {
	spyOn(inspectionSourceReader, "readInspectionSource").mockImplementation(async (sourceReaderOptions) => {
		const sourceReadKey = JSON.stringify([sourceReaderOptions.inspectionKind, [...sourceReaderOptions.files]])
		const sourceRead = sourceReads.get(sourceReadKey) ?? (await readInspectionSource(sourceReaderOptions))

		// keep the source read and return a copy, so no plan changes the source of the next plan
		sourceReads.set(sourceReadKey, sourceRead)
		return structuredClone(sourceRead)
	})
})

// put the connection pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the inspection kinds that offer more than one model. Security reads on Opus alone
const SWITCHED_INSPECTION_KINDS = ["performance", "quality", "upgrades"] as const

// four files without an import between the files. one large file keeps a small change below 30% of the source
const FIRST_COMMIT_FILES = new Map([
	["src/orders.ts", "export const orders = 1\n"],
	["src/users.ts", "export const users = 1\n"],
	["src/prices.ts", "export const prices = 1\n"],
	["src/catalog.ts", `export const catalog = "${"x".repeat(20_000)}"\n`],
])
const FIRST_COMMIT_SHA = "1".repeat(40)

// the four files and a caller of one of them that is too large for a small read without file notes
const CALLER_TEXT = `import { orders } from "./orders"\nexport const caller = [orders, "${"z".repeat(4_000)}"]\n`
const CALLER_COMMIT_FILES = new Map(FIRST_COMMIT_FILES).set("src/caller.ts", CALLER_TEXT)

// return the files with one changed file
function changeFile({
	snapshotFiles,
	changedPath,
	exportedValue,
}: {
	snapshotFiles: Map<string, string>
	changedPath: string
	exportedValue: number
}): Map<string, string> {
	return new Map(snapshotFiles).set(changedPath, `export const value = ${exportedValue}\n`)
}

// read the first commit in full on a model
async function readFirstCommit(
	savedInspectionModel: ReleasedInspectionModel,
	inspectionKind?: InspectionKind,
): Promise<InspectionReadEvidence> {
	const firstReadOptions = {
		inspectionKind,
		savedInspectionModel,
		snapshotFiles: FIRST_COMMIT_FILES,
		commitSha: FIRST_COMMIT_SHA,
	}
	const readPlan = await planCommitRead(firstReadOptions)
	expect(readPlan.decision).toMatchObject({ mode: "full", reasons: ["first"] })
	return stageReadEvidence({ readPlan, commitSha: FIRST_COMMIT_SHA })
}

test.each(SWITCHED_INSPECTION_KINDS)(
	"a saved switch keeps the next %s read incremental for every pair",
	async (inspectionKind) => {
		const nextCommit = {
			snapshotFiles: changeFile({ snapshotFiles: FIRST_COMMIT_FILES, changedPath: "src/orders.ts", exportedValue: 2 }),
			commitSha: "2".repeat(40),
		}
		for (const [earlierInspectionModel, nextInspectionModel] of INSPECTION_MODEL_PAIRS) {
			const readBaseline = await readFirstCommit(earlierInspectionModel, inspectionKind)

			// expect the new model's read to select the same files as a read without the switch
			const sameModelReadPlan = await planCommitRead({
				...nextCommit,
				inspectionKind,
				savedInspectionModel: earlierInspectionModel,
				readBaseline,
			})
			const switchedReadPlan = await planCommitRead({
				...nextCommit,
				inspectionKind,
				savedInspectionModel: nextInspectionModel,
				readBaseline,
			})
			expect(switchedReadPlan.decision).toMatchObject({ mode: "incremental", reasons: [], paths: ["src/orders.ts"] })
			expect(switchedReadPlan.decision).toEqual(sameModelReadPlan.decision)
			expect(switchedReadPlan.aiModelAlias).toBe(toModelIdentity(nextInspectionModel))
			expect(switchedReadPlan.isBaselineUnusable).toBe(false)
		}
	},
)

test.each(SWITCHED_INSPECTION_KINDS)(
	"three switches in a row keep every %s read incremental",
	async (inspectionKind) => {
		// start from a full read on Opus, then change one file before each of the three switches
		let readBaseline = await readFirstCommit("anthropicStandard", inspectionKind)
		let snapshotFiles = FIRST_COMMIT_FILES
		const earlierModelPathsPerRead: unknown[] = []
		for (const [i, [savedInspectionModel, changedPath]] of (
			[
				["anthropicPremium", "src/orders.ts"],
				["openaiPremium", "src/users.ts"],
				["anthropicStandard", "src/prices.ts"],
			] as const
		).entries()) {
			snapshotFiles = changeFile({ snapshotFiles, changedPath, exportedValue: i })
			const commitSha = String(i + 2).repeat(40)
			const readPlan = await planCommitRead({
				inspectionKind,
				savedInspectionModel,
				readBaseline,
				snapshotFiles,
				commitSha,
			})
			expect(readPlan.decision).toMatchObject({ mode: "incremental", reasons: [], paths: [changedPath] })

			// use this read as the baseline of the next read
			readBaseline = await stageReadEvidence({ readPlan, commitSha })
			expect(readBaseline).toMatchObject({
				alias: toModelIdentity(savedInspectionModel),
				lastFullAt: READ_STARTED_AT.toISOString(),
			})
			earlierModelPathsPerRead.push(readBaseline.pathsByEarlierModel)
		}

		// expect each read to name the files that the read left to an earlier model
		expect(earlierModelPathsPerRead).toEqual([
			{ [toModelIdentity("anthropicStandard")]: ["src/catalog.ts", "src/prices.ts", "src/users.ts"] },
			{
				[toModelIdentity("anthropicPremium")]: ["src/orders.ts"],
				[toModelIdentity("anthropicStandard")]: ["src/catalog.ts", "src/prices.ts"],
			},
			{
				[toModelIdentity("anthropicPremium")]: ["src/orders.ts"],
				[toModelIdentity("openaiPremium")]: ["src/users.ts"],
			},
		])
	},
)

test.each(SWITCHED_INSPECTION_KINDS)(
	"after a full %s read with file notes, a small change is a small read on every model",
	async (inspectionKind) => {
		// read the first commit in full on Opus, which leaves file notes
		const readBaseline = await stageReadEvidence({
			readPlan: await planCommitRead({
				inspectionKind,
				savedInspectionModel: "anthropicStandard",
				snapshotFiles: CALLER_COMMIT_FILES,
				commitSha: FIRST_COMMIT_SHA,
			}),
			commitSha: FIRST_COMMIT_SHA,
			inspectionFindingsResult: { architecture: EMPTY_ARCHITECTURE, leadDecisions: {} },
		})
		spyOn(aliases, "hasSharedReadDeployments").mockResolvedValue(true)

		// change a file whose caller is large, and pick other workspaces too. only Opus can use the file notes
		for (const modulePaths of [undefined, ["src"]]) {
			for (const savedInspectionModel of inspectionModels) {
				const readPlan = await planCommitRead({
					inspectionKind,
					savedInspectionModel,
					readBaseline,
					modulePaths,
					snapshotFiles: changeFile({
						snapshotFiles: CALLER_COMMIT_FILES,
						changedPath: "src/orders.ts",
						exportedValue: 2,
					}),
					commitSha: "2".repeat(40),
				})
				expect(readPlan.canUseFileNotes).toBe(savedInspectionModel === "anthropicStandard")
				expect(readPlan.decision).toMatchObject({ mode: "incremental", reasons: [] })
				expect(readPlan.decision.paths.toSorted()).toEqual(["src/caller.ts", "src/orders.ts"])
			}
		}
	},
)

test("every other reason still gives a full read, on the saved model", async () => {
	// a full read on Opus, a later switch to Fable, and one changed file
	const readBaseline = await readFirstCommit("anthropicStandard")
	const nextReadOptions = {
		savedInspectionModel: "anthropicPremium" as const,
		readBaseline,
		snapshotFiles: changeFile({ snapshotFiles: FIRST_COMMIT_FILES, changedPath: "src/orders.ts", exportedValue: 2 }),
		commitSha: "2".repeat(40),
	}
	const longCatalogText = `export const long = "${"y".repeat(20_000)}"\n`

	// one read for each reason: no earlier read, the owner's choice, other module paths, a rewritten history, 90 days, a
	// change of more than 30%, and a caller that is too large for a small read
	const readOptionsByReason: Record<string, PlanCommitReadOptions> = {
		first: { ...nextReadOptions, readBaseline: undefined },
		owner: { ...nextReadOptions, ownerFull: true },
		selection: { ...nextReadOptions, modulePaths: ["src"] },
		baseline: { ...nextReadOptions, isAncestor: false },
		age: { ...nextReadOptions, readBaseline: { ...readBaseline, lastFullAt: "2026-01-01T00:00:00Z" } },
		change: { ...nextReadOptions, snapshotFiles: new Map(FIRST_COMMIT_FILES).set("src/catalog.ts", longCatalogText) },
		coverage: {
			...nextReadOptions,
			readBaseline: await stageReadEvidence({
				readPlan: await planCommitRead({
					savedInspectionModel: "anthropicStandard",
					snapshotFiles: CALLER_COMMIT_FILES,
					commitSha: FIRST_COMMIT_SHA,
				}),
				commitSha: FIRST_COMMIT_SHA,
			}),
			snapshotFiles: changeFile({ snapshotFiles: CALLER_COMMIT_FILES, changedPath: "src/orders.ts", exportedValue: 2 }),
		},
	}
	for (const [fullReadReason, readOptions] of Object.entries(readOptionsByReason)) {
		const readPlan = await planCommitRead(readOptions)
		expect(readPlan.decision).toMatchObject({ mode: "full", reasons: [fullReadReason] })
		expect(readPlan.aiModelAlias).toBe(toModelIdentity("anthropicPremium"))
	}
})

test.each(SWITCHED_INSPECTION_KINDS)(
	"Edit inspection, the dialog and the %s read agree on mode, model and estimate",
	async (inspectionKind) => {
		const snapshotFiles = changeFile({
			snapshotFiles: FIRST_COMMIT_FILES,
			changedPath: "src/orders.ts",
			exportedValue: 2,
		})
		const previewInput = { topicId: "topic-1", userId: "owner-1", ownerFull: false, includeFullInspection: true }
		spyOn(skillReviews, "estimateSkillReviews").mockResolvedValue(undefined)
		for (const [earlierInspectionModel, nextInspectionModel] of INSPECTION_MODEL_PAIRS) {
			// estimate the read on the chosen model in Edit inspection while the earlier model is still saved
			const readBaseline = await readFirstCommit(earlierInspectionModel, inspectionKind)
			stubPreviewedRepository(readBaseline, snapshotFiles, { inspectionKind, inspectionModel: earlierInspectionModel })
			stubModelIdentities()
			const inspectionDraft = { inspectionModel: nextInspectionModel, encryptedModulePaths: encryptPrivateText("[]") }
			const draftQuotes = await previewInspectionReadHere({ ...previewInput, draft: inspectionDraft })

			// estimate the same read in the dialog after the save
			stubPreviewedRepository(readBaseline, snapshotFiles, { inspectionKind, inspectionModel: nextInspectionModel })
			stubModelIdentities()
			const savedQuotes = await previewInspectionReadHere(previewInput)
			expect(savedQuotes?.quote).toMatchObject({
				mode: "incremental",
				reasons: [],
				inspectionModel: nextInspectionModel,
				alias: toModelIdentity(nextInspectionModel),
			})
			expect(savedQuotes?.fullInspection).toMatchObject({ mode: "full", inspectionModel: nextInspectionModel })
			expect(draftQuotes).toEqual(savedQuotes)

			// expect a read that starts from the quote to keep its mode and model
			const { alias: readAlias, mode: readMode, commitSha = "" } = savedQuotes?.quote ?? {}
			const readPlan = await planCommitRead({
				inspectionKind,
				savedInspectionModel: nextInspectionModel,
				readBaseline,
				snapshotFiles,
				commitSha,
			})
			await pinInspectionRead({ ...TEST_PINNED_READ, readAlias, readMode } as PinnedInspectionRow, readPlan)
		}
	},
)

test("a running read ends on the model that it started with, and the next read starts from its baseline", async () => {
	// plan a read that pinned Fable while the owner saved Astra
	const readBaseline = await readFirstCommit("anthropicStandard")
	const snapshotFiles = changeFile({
		snapshotFiles: FIRST_COMMIT_FILES,
		changedPath: "src/orders.ts",
		exportedValue: 2,
	})
	const commitSha = "2".repeat(40)
	const runningReadOptions = {
		savedInspectionModel: "openaiPremium",
		pinnedInspectionModel: "anthropicPremium",
		readBaseline,
		snapshotFiles,
	} as const
	const runningReadPlan = await planCommitRead({ ...runningReadOptions, commitSha })
	expect(runningReadPlan.aiModelAlias).toBe(toModelIdentity("anthropicPremium"))

	// expect the next read to be incremental on Astra
	const runningReadBaseline = await stageReadEvidence({ readPlan: runningReadPlan, commitSha })
	expect(runningReadBaseline.alias).toBe(toModelIdentity("anthropicPremium"))
	const nextReadPlan = await planCommitRead({
		savedInspectionModel: "openaiPremium",
		readBaseline: runningReadBaseline,
		snapshotFiles: changeFile({ snapshotFiles, changedPath: "src/users.ts", exportedValue: 3 }),
		commitSha: "3".repeat(40),
	})
	expect(nextReadPlan.decision).toMatchObject({ mode: "incremental", reasons: [], paths: ["src/users.ts"] })
	expect(nextReadPlan.aiModelAlias).toBe(toModelIdentity("openaiPremium"))
})

test("a running read on the owner's key keeps its model after the owner selects another model", async () => {
	// stub the owner's connection. Fable is selected, and every pinned model has a grant
	const customerInspectionGrantSpy = spyOn(inspectionBillingPin, "customerInspectionGrant").mockImplementation(
		async (_ownerId, _handle, _inspectionKind, { pinnedModelId } = {}) =>
			({
				credential: { provider: "anthropic", apiKey: "test-key" },
				modelId: pinnedModelId ?? "claude-fable-5-2",
				efforts: ["high"],
			}) as unknown as Awaited<ReturnType<typeof inspectionBillingPin.customerInspectionGrant>>,
	)

	// expect the identity of the pinned model, or of the selected model if no model is pinned
	const selectedModelIdentity = await customerModelIdentity("owner-1", "performance")
	const pinnedModelIdentity = await customerModelIdentity("owner-1", "performance", "claude-opus-5-6")
	expect(pinnedModelIdentity).not.toBe(selectedModelIdentity)
	expect(await customerModelIdentity("owner-1", "performance", "claude-fable-5-2")).toBe(selectedModelIdentity)
	expect(customerInspectionGrantSpy.mock.calls.map(([, , , grantOptions]) => grantOptions?.pinnedModelId)).toEqual([
		undefined,
		"claude-opus-5-6",
		"claude-fable-5-2",
	])
})

// the inspection evaluations' fixture repositories. the fixture reader loads each fixture with no request.
// the finding pass runs on a loaded fixture. only the finding pass calls the model
import { join } from "node:path"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { inspectionFixEfforts } from "@carlnotes/contracts/inspectionFindings"
import {
	INSPECTION_KINDS,
	type InspectionGap,
	inspectionFindingTypes,
	inspectionSubjects,
	isPerformanceControlSubject,
	toInspectionReservationCents,
} from "@carlnotes/contracts/inspections"
import { withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import {
	findInspectionFindings,
	type InspectionFindingsResult,
} from "@carlnotes/pipeline/inspections/findInspectionFindings"
import { createFixtureRepositoryReader } from "@carlnotes/pipeline/inspections/fixtureRepositoryReader"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpoint,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import type { FixtureEvidence } from "@carlnotes/pipeline/inspections/inspectionFinderOptions"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import { toInspectionGaps } from "@carlnotes/pipeline/inspections/inspectionReportCoverage"
import type { InspectionFileChanges } from "@carlnotes/pipeline/inspections/inspectionRepositoryMap"
import {
	listSnapshotFilePaths,
	redactPerformanceConfigSecrets,
} from "@carlnotes/pipeline/inspections/inspectionSnapshot"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { type InspectionContext, readInspectionContext } from "@carlnotes/pipeline/inspections/readInspectionContext"
import {
	hasUnverifiedEarlierFindings,
	recheckInspectionFindings,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import type { RepositoryMetadata, RepositoryTreeEntry } from "@carlnotes/pipeline/inspections/repositoryReader"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { z } from "zod"

// keep the original detection threshold separate from the two control suites
export const PERFORMANCE_CONTROL_FIXTURE_NAMES = ["model-calls", "worker-deploys"]
export const BASELINE_PERFORMANCE_FIXTURE_NAMES = ["orders-api", "inventory-service", "shop-monorepo"] as const

// the Go repository. the Performance, Quality and Security kinds each read the repository against labels of their own
export const GO_FIXTURE_NAMES = ["freight-gateway/performance", "freight-gateway/quality", "freight-gateway/security"]

// the folder that holds every fixture
export const FIXTURE_REPOSITORIES_PATH = join(import.meta.dir, "repositories")

// the hosts a fixture's reads replace, which a request to fails the run
const REFUSED_HOSTS = [
	"pypi.org",
	"files.pythonhosted.org",
	"registry.npmjs.org",
	"proxy.golang.org",
	"crates.io",
	"static.crates.io",
	"index.crates.io",
	"repo1.maven.org",
	"repo.maven.apache.org",
	"packagist.org",
	"repo.packagist.org",
	"api.nuget.org",
	"www.nuget.org",
	"rubygems.org",
	"index.rubygems.org",
	"github.com",
	"api.github.com",
	"codeload.github.com",
	"api.exa.ai",
]

// a fixture's labels.json: the module paths the evaluation picks, each planted issue by its fingerprint with the fix
// effort its fix takes, and each clean symbol by its file and name. a clean symbol has no finding type, so a finding of
// any type there flags it. a fixture with a fake key names the part of the key that no stored text may hold. an unknown
// key fails, because a misspelled one would change the score with no sign of it
const inspectionFixtureLabels = z.strictObject({
	inspectionKind: z.enum(["performance", "quality", "security"]).optional(),
	modulePaths: z.array(z.string()).nullable(),
	secretMarker: z.string().optional(),
	plantedFindings: z.array(
		z.strictObject({
			filePath: z.string(),
			symbolName: z.string(),
			findingType: z.enum(inspectionFindingTypes),
			fixEffort: z.enum(inspectionFixEfforts),
			focusLine: z.number().int().positive().optional(),
			subject: z.enum(inspectionSubjects).optional(),
			fingerprint: z.string(),
			// the other symbols where a report of this finding type names the same issue, such as the query of a planted loop
			otherIssueSymbols: z.array(z.strictObject({ filePath: z.string(), symbolName: z.string() })).optional(),
		}),
	),
	cleanSymbols: z.array(z.strictObject({ filePath: z.string(), symbolName: z.string() })),
})
export type InspectionFixtureLabels = z.infer<typeof inspectionFixtureLabels> & {
	// the symbols that the labels of the fixture's other kinds plant
	otherKindSymbols?: LabelledSymbol[]
}
export type LabelledSymbol = { filePath: string; symbolName: string }

// what the finding pass reads of a fixture, with its labels and the repository its manifest names
export type InspectionFixture = {
	labels: InspectionFixtureLabels
	repository: RepositoryMetadata
	commitSha: string
	treeEntries: RepositoryTreeEntry[]
	snapshotFiles: Map<string, string>
	context: InspectionContext
}

// a finding pass's result on a fixture, with what the pass, the architecture read, and the context cost
export type FixtureInspectionFindingPass = InspectionFindingsResult & {
	costDollars: number
	coveredPathsBySubject: Map<string, Set<string>>
	unfinishedSubjects: string[]
	reportGaps: InspectionGap[]
	verifiedFingerprints: string[]
	recheckDecisions: Record<string, string>
}

/**
 * Loads a fixture by its name. The name is the folder plus a slash and the kind if each kind has labels of its own.
 * The snapshot holds the files that the labels' kind reads, or that another kind reads if one is given.
 */
export async function loadNamedFixture(
	fixtureName: string,
	snapshotInspectionKind?: InspectionKind,
): Promise<InspectionFixture> {
	const [folderName = "", labelsInspectionKind] = fixtureName.split("/")
	const labelsFileName = labelsInspectionKind ? `labels-${labelsInspectionKind}.json` : "labels.json"
	return await loadInspectionFixture(
		join(FIXTURE_REPOSITORIES_PATH, folderName),
		labelsFileName,
		snapshotInspectionKind,
	)
}

/**
 * Loads a fixture as the finding pass reads it: the commit, the tree, the snapshot at the labels' module paths, and the
 * context from the fixture's releases and pages. Rejects if the tree no longer matches the manifest.
 */
export async function loadInspectionFixture(
	folderPath: string,
	labelsFileName = "labels.json",
	snapshotInspectionKind?: InspectionKind,
): Promise<InspectionFixture> {
	// the labels, and the reader, which refuses a changed tree
	const labels: InspectionFixtureLabels = {
		...(await readLabels(folderPath, labelsFileName)),
		otherKindSymbols: await readOtherKindSymbols(folderPath, labelsFileName),
	}
	const reader = await createFixtureRepositoryReader(folderPath)

	// the repository by the id its manifest names, which the reader has checked, its one commit, and the tree at it
	const { githubRepositoryId }: { githubRepositoryId: number } = await Bun.file(
		join(folderPath, "manifest.json"),
	).json()
	const repository = await reader.readRepositoryById(githubRepositoryId)
	const commitSha = await reader.readDefaultBranchCommit(repository)
	const treeEntries = await reader.listTree(repository, commitSha)

	// the snapshot's files at the picked module paths, read straight from the tree
	const inspectionKind = snapshotInspectionKind ?? labels.inspectionKind ?? "performance"
	const snapshotPaths = await listSnapshotFilePaths({
		reader,
		repository,
		commitSha,
		modulePaths: labels.modulePaths,
		inspectionKind,
	})
	const snapshotFiles = await reader.readFiles(repository, commitSha, snapshotPaths)
	if (inspectionKind === "performance") {
		redactPerformanceConfigSecrets(snapshotFiles)
	}

	// the context, each page served from the fixture. a page the manifest does not list is a failed read
	const context = await readInspectionContext({
		reader,
		repository,
		commitSha,
		readContextPage: async (url) => {
			const [contextPage] = await reader.readContextPages([url])
			if (!contextPage) {
				throw new Error(`the fixture lists no context page at ${url}`)
			}
			return { text: contextPage.text, costDollars: 0 }
		},
	})
	return { labels, repository, commitSha, treeEntries, snapshotFiles, context }
}

async function readLabels(
	folderPath: string,
	labelsFileName: string,
): Promise<z.infer<typeof inspectionFixtureLabels>> {
	return inspectionFixtureLabels.parse(await Bun.file(join(folderPath, labelsFileName)).json())
}

// the symbols that the fixture's other label files plant. a fixture with one label file has no such symbols
async function readOtherKindSymbols(folderPath: string, labelsFileName: string): Promise<LabelledSymbol[]> {
	const otherLabelsFileNames = [...new Bun.Glob("labels*.json").scanSync(folderPath)].filter(
		(fileName) => fileName !== labelsFileName,
	)
	const otherKindLabels = await Promise.all(otherLabelsFileNames.map((fileName) => readLabels(folderPath, fileName)))
	return otherKindLabels.flatMap(({ plantedFindings }) => plantedFindings)
}

/**
 * Replaces fetch with a function that throws an error for any request to GitHub, Exa or a package registry.
 */
export function refuseRepositoryRequests(): void {
	// every other request goes to the fetch this one replaces
	const proxyFetch = globalThis.fetch
	globalThis.fetch = Object.assign(
		(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
			const { hostname } = new URL(input instanceof Request ? input.url : input)
			if (REFUSED_HOSTS.includes(hostname)) {
				throw new Error(`an inspection eval sent a request to ${hostname}`)
			}
			return proxyFetch(input, init)
		},
		{ preconnect: proxyFetch.preconnect },
	)
}

// the pass's own findings and each earlier finding that no recheck refuted
function combinedFindings(
	finalCheckpoint: NonNullable<Awaited<ReturnType<ReturnType<typeof createMemoryCheckpointStore>["read"]>>>,
	priorInspectionFindings: VerifiedInspectionFinding[] = [],
): VerifiedInspectionFinding[] {
	// Carry forward only findings preserved by the recheck.
	const openInspectionFindings = [...finalCheckpoint.pass.findings]
	for (const storedInspectionFinding of priorInspectionFindings) {
		const recheckResult = finalCheckpoint.rechecks?.results[storedInspectionFinding.fingerprint]
		if (
			recheckResult?.mechanismStatus !== "absent" &&
			!openInspectionFindings.some(
				(inspectionFinding) => inspectionFinding.fingerprint === storedInspectionFinding.fingerprint,
			)
		) {
			openInspectionFindings.push(storedInspectionFinding)
		}
	}
	// Return each still-open fingerprint once.
	return openInspectionFindings
}
// Capture the same coverage reasons as publication while the fixture checkpoint still exists.
export function fixtureReadOutcome(
	checkpoint: InspectionCheckpoint,
	hasMissingRecheck: boolean,
): Pick<FixtureInspectionFindingPass, "reportGaps" | "passEnding"> {
	const reportGaps = toInspectionGaps({}, checkpoint, hasMissingRecheck ? [{ reason: "earlierRecheck" }] : [], false)
	const status = checkpoint.pass.ending?.status ?? "partial"
	return { reportGaps, passEnding: reportGaps.length && status === "finished" ? "partial" : status }
}

type FixtureInspectionFindingPassOptions = {
	previousRead?: {
		fixturePair?: FixtureEvidence
		findings: VerifiedInspectionFinding[]
		selectedPaths: string[]
		fileChanges: InspectionFileChanges
	}
	frozenRead?: ReadonlyMap<string, import("@carlnotes/pipeline/inspections/inspectionFileNotes").InspectionFileNote>
	fixturePair?: FixtureEvidence
	// whether the read uses file notes. if false, the ordinary finder reads the fixture
	shouldUseFileNotes?: boolean
	observePass?: (pass: Readonly<InspectionCheckpoint["pass"]>) => void
}

/**
 * Runs an inspection kind's finding pass, rechecks and architecture read on a fixture within the kind's Budget.
 * Returns the result with the costs of the pass, the architecture read and the context. It calls the model.
 */
export async function runFixtureInspectionFindingPass(
	fixture: InspectionFixture,
	{
		previousRead,
		frozenRead,
		fixturePair,
		shouldUseFileNotes = true,
		observePass,
	}: FixtureInspectionFindingPassOptions = {},
): Promise<FixtureInspectionFindingPass> {
	// the pass at the labels' module paths, from a fresh checkpoint
	const checkpointStore = createMemoryCheckpointStore()
	const inspectionKind = fixture.labels.inspectionKind ?? "performance"
	const shouldVerifyPerformanceControls = fixture.labels.plantedFindings.some((inspectionFinding) =>
		isPerformanceControlSubject(inspectionFinding.subject),
	)
	const coveredPathsBySubject = new Map<string, Set<string>>()
	if (shouldVerifyPerformanceControls || observePass) {
		// collect covered paths before each subject resets them
		const writeCheckpoint = checkpointStore.write
		checkpointStore.write = async (checkpoint, dollars) => {
			// track paths for the performance control
			const inspectionSubject = (checkpoint.pass.activeSubjects ?? INSPECTION_KINDS[inspectionKind].subjects)[
				checkpoint.pass.subjectIndex ?? -1
			] as (typeof INSPECTION_KINDS)[typeof inspectionKind]["subjects"][number] | undefined
			if (isPerformanceControlSubject(inspectionSubject)) {
				const paths = coveredPathsBySubject.get(inspectionSubject) ?? new Set<string>()
				// merge checkpoint paths into the subject's coverage
				for (const path of checkpoint.pass.coveredPaths ?? []) {
					paths.add(path)
				}
				coveredPathsBySubject.set(inspectionSubject, paths)
			}
			// delegate to the original checkpoint writer
			await writeCheckpoint(checkpoint, dollars)
			// observe only saved steps so repeated tool turns count as one escalation
			observePass?.(checkpoint.pass)
		}
	}
	const inspectionOptions = {
		useFileNotes: shouldUseFileNotes,
		fixturePair: previousRead?.fixturePair ?? fixturePair,
		frozenRead,
		scopedReads: true,
		readMode: previousRead ? ("incremental" as const) : ("full" as const),
		selectedPaths: previousRead?.selectedPaths,
		fileChanges: previousRead?.fileChanges,
		inspectionKind,
		repository: fixture.repository,
		snapshotFiles: fixture.snapshotFiles,
		sourceRead: await readSnapshotSource({ snapshotFiles: fixture.snapshotFiles, inspectionKind }),
		treeEntries: fixture.treeEntries,
		context: fixture.context,
		modulePaths: fixture.labels.modulePaths,
		reservedCents: toInspectionReservationCents(inspectionKind),
		checkpointStore,
		storedFindings: (previousRead?.findings ?? []).map((inspectionFinding) => ({
			...inspectionFinding,
			id: inspectionFinding.fingerprint,
			status: "open" as const,
		})),
	}
	const findInspectionFindingsResult = await findInspectionFindings(inspectionOptions)
	const verifiedFingerprints = findInspectionFindingsResult.inspectionFindings.map((row) => row.fingerprint)
	// Exercise the production judgment path on every finding, independently of the planted labels.
	await withInspectionStep("recheck", () => recheckInspectionFindings(inspectionOptions))
	await prepareInspectionGuidance(inspectionOptions)

	// what the pass spent, with the architecture read and the context
	const finalCheckpoint = await checkpointStore.read()
	if (!finalCheckpoint) {
		throw new Error("Missing inspection checkpoint")
	}
	// Read the final committed per-subject coverage, including a last turn that advanced the cursor.
	for (const [subjectName, coveredPaths] of Object.entries(finalCheckpoint.pass.subjectReads ?? {})) {
		coveredPathsBySubject.set(subjectName, new Set(coveredPaths))
	}
	const openInspectionFindings = combinedFindings(finalCheckpoint, previousRead?.findings)
	const missingRecheck = hasUnverifiedEarlierFindings(inspectionOptions, finalCheckpoint)
	// Distinguish an unresolved judgment from a report made again in the target read.
	const recheckDecisions = Object.fromEntries(
		inspectionOptions.storedFindings.map((row) => {
			const result = finalCheckpoint.rechecks?.results[row.id]
			const decision = result?.isCut
				? "truncated"
				: (result?.mechanismStatus ?? (verifiedFingerprints.includes(row.fingerprint) ? "reported" : "unresolved"))
			return [row.fingerprint, decision]
		}),
	)
	// combine pass, guidance and recheck costs
	const passDollars =
		finalCheckpoint.pass.spentDollars +
		(finalCheckpoint.guidanceDollars ?? 0) +
		(finalCheckpoint.rechecks?.spentDollars ?? 0)
	return {
		...findInspectionFindingsResult,
		coveredPathsBySubject,
		unfinishedSubjects: finalCheckpoint.pass.unfinishedSubjects ?? [],
		inspectionFindings: openInspectionFindings,
		decisions: finalCheckpoint.pass.decisions ?? [],
		...fixtureReadOutcome(finalCheckpoint, missingRecheck),
		verifiedFingerprints,
		recheckDecisions,
		costDollars: passDollars + findInspectionFindingsResult.architectureDollars + fixture.context.costDollars,
	}
}

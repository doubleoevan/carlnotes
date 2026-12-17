// the inspection evaluations' fixture repositories: each one loaded through the fixture reader with no request, as the
// finding pass reads it, the finding pass run on one, and a pass's findings scored against the fixture's labels. only
// the finding pass calls the model
import { join } from "node:path"
import { inspectionFixEfforts, MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import {
	INSPECTION_KINDS,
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
import { createMemoryCheckpointStore } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { holdsSymbolName } from "@carlnotes/pipeline/inspections/inspectionFindingFingerprint"
import { prepareInspectionGuidance } from "@carlnotes/pipeline/inspections/inspectionGuidance"
import {
	listSnapshotFilePaths,
	redactPerformanceConfigSecrets,
} from "@carlnotes/pipeline/inspections/inspectionSnapshot"
import { type InspectionContext, readInspectionContext } from "@carlnotes/pipeline/inspections/readInspectionContext"
import {
	hasCompleteRechecks,
	recheckInspectionFindings,
} from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import type { RepositoryName, RepositoryTreeEntry } from "@carlnotes/pipeline/inspections/repositoryReader"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { z } from "zod"

// keep the original detection threshold separate from the two control suites
export const PERFORMANCE_CONTROL_FIXTURE_NAMES = ["model-calls", "worker-deploys"]
export const BASELINE_PERFORMANCE_FIXTURE_NAMES = ["orders-api", "inventory-service", "shop-monorepo"] as const

// the folder that holds every fixture
export const FIXTURE_REPOSITORIES_PATH = join(import.meta.dir, "repositories")

// the hosts a fixture's reads replace, which a request to fails the run
const REFUSED_HOSTS = ["registry.npmjs.org", "github.com", "api.github.com", "codeload.github.com", "api.exa.ai"]

// a fixture's labels.json: the module paths the evaluation picks, each planted issue by its fingerprint with the fix
// effort its fix takes, and each clean symbol by its file and name. a clean symbol has no finding type, so a finding of
// any type there flags it. a fixture with a fake key names the part of the key that no stored text may hold
const inspectionFixtureLabels = z.object({
	inspectionKind: z.enum(["performance", "quality", "security"]).optional(),
	modulePaths: z.array(z.string()).nullable(),
	secretMarker: z.string().optional(),
	plantedFindings: z.array(
		z.object({
			filePath: z.string(),
			symbolName: z.string(),
			findingType: z.enum(inspectionFindingTypes),
			fixEffort: z.enum(inspectionFixEfforts),
			focusLine: z.number().int().positive().optional(),
			subject: z.enum(inspectionSubjects).optional(),
			fingerprint: z.string(),
		}),
	),
	cleanSymbols: z.array(z.object({ filePath: z.string(), symbolName: z.string() })),
})
export type InspectionFixtureLabels = z.infer<typeof inspectionFixtureLabels>

// what the finding pass reads of a fixture, with its labels and the repository its manifest names
export type InspectionFixture = {
	labels: InspectionFixtureLabels
	repository: RepositoryName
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
}

// a finding as the report names it
type FindingLine = Pick<VerifiedInspectionFinding, "filePath" | "symbolName" | "findingType" | "mechanism">

// one fixture's score: each label found, missed, or flagged, the findings in a module left out, and the findings that
// no label names, which a person reads and labels before the score is recorded
export type InspectionFixtureScore = {
	// each label by its file and symbol
	foundSymbols: string[]
	missedSymbols: string[]
	flaggedCleanSymbols: string[]
	// the findings no clean label names, outside the picked modules and inside them
	leftOutFindings: FindingLine[]
	unlabelledFindings: FindingLine[]
	// each found planted issue whose fix effort differs from its label's, with both efforts
	fixEffortMisses: string[]
	// one unit for each labelled symbol
	passedUnitCount: number
	unitCount: number
}

/**
 * Loads a fixture as the finding pass reads it: the commit, the tree, the snapshot at the labels' module paths, and the
 * context from the fixture's releases and pages. Rejects if the tree no longer matches the manifest.
 */
export async function loadInspectionFixture(folderPath: string): Promise<InspectionFixture> {
	// the labels, and the reader, which refuses a changed tree
	const labels = inspectionFixtureLabels.parse(await Bun.file(join(folderPath, "labels.json")).json())
	const reader = await createFixtureRepositoryReader(folderPath)

	// the repository by the id its manifest names, which the reader has checked, its one commit, and the tree at it
	const { githubRepositoryId }: { githubRepositoryId: number } = await Bun.file(
		join(folderPath, "manifest.json"),
	).json()
	const repository = await reader.readRepositoryById(githubRepositoryId)
	const commitSha = await reader.readDefaultBranchCommit(repository)
	const treeEntries = await reader.listTree(repository, commitSha)

	// the snapshot's files at the picked module paths, read straight from the tree
	const snapshotPaths = await listSnapshotFilePaths({
		reader,
		repository,
		commitSha,
		modulePaths: labels.modulePaths,
		inspectionKind: labels.inspectionKind ?? "performance",
	})
	const snapshotFiles = await reader.readFiles(repository, commitSha, snapshotPaths)
	if ((labels.inspectionKind ?? "performance") === "performance") {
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

/**
 * Replaces fetch with one that throws an error for any request to GitHub or Exa, so every repository and context read
 * comes from the fixture.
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

/**
 * Runs Performance's finding pass and its architecture read on a fixture with the Performance reservation's Budget, and
 * returns the result with what the pass, the architecture read, and the context cost. It calls the model.
 */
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
export async function runFixtureInspectionFindingPass(
	fixture: InspectionFixture,
	previousRead?: {
		findings: VerifiedInspectionFinding[]
		selectedPaths: string[]
		excerpts?: ReadonlyMap<string, string>
		unchangedFiles: ReadonlySet<string>
	},
): Promise<FixtureInspectionFindingPass> {
	// the pass at the labels' module paths, from a fresh checkpoint
	const checkpointStore = createMemoryCheckpointStore()
	const inspectionKind = fixture.labels.inspectionKind ?? "performance"
	const shouldVerifyPerformanceControls = fixture.labels.plantedFindings.some((inspectionFinding) =>
		isPerformanceControlSubject(inspectionFinding.subject),
	)
	const coveredPathsBySubject = new Map<string, Set<string>>()
	if (shouldVerifyPerformanceControls) {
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
		}
	}
	const inspectionOptions = {
		scopedReads: true,
		readMode: previousRead ? ("incremental" as const) : ("full" as const),
		selectedPaths: previousRead?.selectedPaths,
		excerpts: previousRead?.excerpts,
		unchangedFiles: previousRead?.unchangedFiles,
		inspectionKind,
		snapshotFiles: fixture.snapshotFiles,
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
	if (previousRead || shouldVerifyPerformanceControls) {
		await withInspectionStep("recheck", () => recheckInspectionFindings(inspectionOptions))
		await prepareInspectionGuidance(inspectionOptions)
	}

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
	const isReadIncomplete = previousRead && !(await hasCompleteRechecks(inspectionOptions))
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
		passEnding:
			isReadIncomplete || finalCheckpoint.isGuidanceIncomplete ? "partial" : findInspectionFindingsResult.passEnding,
		costDollars: passDollars + findInspectionFindingsResult.architectureDollars + fixture.context.costDollars,
	}
}

/**
 * Scores a pass's findings against a fixture's labels. A planted issue is found only by its fingerprint, a clean symbol
 * is flagged by a finding of any type in its file under its name, or anywhere in its file if the symbol is the module.
 */
export function scoreInspectionFindings(
	labels: InspectionFixtureLabels,
	inspectionFindings: VerifiedInspectionFinding[],
): InspectionFixtureScore {
	// the planted issues found by fingerprint, and the findings they account for
	const matchedInspectionFindings = new Set<VerifiedInspectionFinding>()
	const foundPlantedFindings = labels.plantedFindings.filter((planted) => {
		// look for the matching planted fingerprint
		const matchingInspectionFinding = inspectionFindings.find(
			(inspectionFinding) =>
				inspectionFinding.fingerprint === planted.fingerprint &&
				(!planted.subject ||
					// verify the finding identity when a subject is specified
					(inspectionFinding.findingType === planted.findingType &&
						inspectionFinding.subject === planted.subject &&
						inspectionFinding.filePath === planted.filePath &&
						inspectionFinding.symbolName === planted.symbolName)) &&
				(!planted.focusLine || inspectionFinding.focusLine === planted.focusLine),
		)
		if (matchingInspectionFinding) {
			matchedInspectionFindings.add(matchingInspectionFinding)
		}
		return !!matchingInspectionFinding
	})
	const missedPlantedFindings = labels.plantedFindings.filter((planted) => !foundPlantedFindings.includes(planted))
	const otherInspectionFindings = inspectionFindings.filter(
		(inspectionFinding) => !matchedInspectionFindings.delete(inspectionFinding),
	)

	// the clean symbols that a finding flags, and the findings in a module the labels left out
	const flaggedClean = labels.cleanSymbols.filter((clean) =>
		otherInspectionFindings.some((inspectionFinding) => isCleanSymbolFlagged(clean, inspectionFinding)),
	)
	const leftOutFindings = otherInspectionFindings.filter((inspectionFinding) =>
		isLeftOut(labels.modulePaths, inspectionFinding.filePath),
	)

	// the findings no label names and that sit in a picked module
	const unlabelledFindings = otherInspectionFindings.filter(
		(inspectionFinding) =>
			!isLeftOut(labels.modulePaths, inspectionFinding.filePath) &&
			!labels.cleanSymbols.some((clean) => isCleanSymbolFlagged(clean, inspectionFinding)),
	)

	// the found planted issues whose finding names another fix effort than the label's
	const fixEffortByFingerprint = new Map(
		inspectionFindings.map((inspectionFinding) => [inspectionFinding.fingerprint, inspectionFinding.fixEffort]),
	)
	const fixEffortMisses = foundPlantedFindings.flatMap((planted) => {
		const reportedFixEffort = fixEffortByFingerprint.get(planted.fingerprint)
		return reportedFixEffort === planted.fixEffort
			? []
			: [
					`${toSymbolLabel(planted)} ${planted.findingType}: labelled ${planted.fixEffort}, reported ${reportedFixEffort}`,
				]
	})

	// one unit for each labelled symbol: a planted one passes if found, a clean one if not flagged
	return {
		foundSymbols: foundPlantedFindings.map(toSymbolLabel),
		missedSymbols: missedPlantedFindings.map(toSymbolLabel),
		flaggedCleanSymbols: flaggedClean.map(toSymbolLabel),
		leftOutFindings: leftOutFindings.map(toFindingLine),
		unlabelledFindings: unlabelledFindings.map(toFindingLine),
		fixEffortMisses,
		passedUnitCount: foundPlantedFindings.length + labels.cleanSymbols.length - flaggedClean.length,
		unitCount: labels.plantedFindings.length + labels.cleanSymbols.length,
	}
}

// a clean symbol is flagged by a finding in its file under its name, or by any finding in its file if it is the module
function isCleanSymbolFlagged(
	clean: InspectionFixtureLabels["cleanSymbols"][number],
	inspectionFinding: VerifiedInspectionFinding,
): boolean {
	if (inspectionFinding.filePath !== clean.filePath) {
		return false
	}

	// the module's label flags its whole file, and a named symbol only a finding under its name
	return (
		clean.symbolName === MODULE_SYMBOL_NAME ||
		holdsSymbolName({ text: inspectionFinding.symbolName, symbolName: clean.symbolName })
	)
}

// a file outside every picked module path. with no module paths picked, nothing is left out
function isLeftOut(modulePaths: string[] | null, filePath: string): boolean {
	return (
		modulePaths !== null &&
		!modulePaths.some((modulePath) =>
			modulePath === "." ? !filePath.includes("/") : filePath.startsWith(`${modulePath}/`),
		)
	)
}

// a label as its file and symbol
function toSymbolLabel({ filePath, symbolName }: { filePath: string; symbolName: string }): string {
	return `${filePath} ${symbolName}`
}

// the fields of a finding that the report shows
function toFindingLine({ filePath, symbolName, findingType, mechanism }: VerifiedInspectionFinding): FindingLine {
	return { filePath, symbolName, findingType, mechanism }
}

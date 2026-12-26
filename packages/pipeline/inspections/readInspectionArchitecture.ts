// an Inspection's architecture read: one schema-locked call with no tools on the kind's model, given the commit's tree
// listing with sizes, the manifests and READMEs, the verified findings, and the risk places from the finding pass. it
// returns the components, the edges between them, the ordered groups, and the risk places. code drops a file path that
// is not in the snapshot, a component with none left, and a risk place whose path is not in the tree
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	INSPECTION_KIND_NAMES,
	INSPECTION_SUBJECT_NAMES,
	toInspectionFindingSubject,
} from "@carlnotes/contracts/inspections"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { PackageRepository } from "./dependencyAddresses"
import { isDotnetManifest } from "./dotnetManifestPaths"
import { writeInspectionFieldNotesBlock } from "./inspectionFieldNotes"
import { isReadmePath } from "./inspectionFileRules"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { isRubyManifest } from "./rubyFilePaths"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { findSecretValues, redactSecretValues } from "./secretValues"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the most tree entries, manifest and README files, and characters of each such file the call is given
const MAX_TREE_ENTRIES = 5000
const MAX_MANIFEST_FILES = 40
const MAX_MANIFEST_CHARACTERS = 4000

// the manifests that name a repository's packages and dependencies. a .NET project file and a gemspec have a name of
// their own
const MANIFEST_FILE_NAMES = new Set([
	"package.json",
	"pnpm-workspace.yaml",
	"go.mod",
	"go.work",
	"Cargo.toml",
	"pyproject.toml",
	"requirements.txt",
	"pom.xml",
	"build.gradle",
	"build.gradle.kts",
	"settings.gradle",
	"settings.gradle.kts",
	"composer.json",
])

// a risk place: a path, and one sentence on the risk that lives there
export const riskPlace = z.strictObject({ path: z.string(), description: z.string() })
export type RiskPlace = z.infer<typeof riskPlace>

// the architecture read as the call returns it and as it is stored
const inspectionArchitecture = z.strictObject({
	components: z.array(z.strictObject({ name: z.string(), role: z.string(), filePaths: z.array(z.string()) })),
	edges: z.array(z.strictObject({ from: z.string(), to: z.string(), label: z.string() })),
	groups: z.array(z.strictObject({ name: z.string(), componentNames: z.array(z.string()) })),
	riskPlaces: z.array(riskPlace),
})
export type InspectionArchitecture = z.infer<typeof inspectionArchitecture>

// an architecture read with nothing in it
export const EMPTY_ARCHITECTURE: InspectionArchitecture = { components: [], edges: [], groups: [], riskPlaces: [] }

// what the read is given, and the cents it may spend
export type ReadInspectionArchitectureOptions = {
	signal?: AbortSignal
	inspectionKind: InspectionKind
	litellmApiKey?: string
	// the commit's tree, the snapshot's files, and what the finding pass found
	treeEntries: RepositoryTreeEntry[]
	snapshotFiles: Map<string, string>
	findings: VerifiedInspectionFinding[]
	riskPlaces: RiskPlace[]
	// the Topic's active field notes, newest first, as background
	fieldNotes?: string[]
	// the repository that the files belong to, which decides the server names that a model may read
	repository: PackageRepository
	limitCents: number
}

/**
 * Makes the architecture read, and returns it checked against the snapshot and the tree, with its cost. A limit with no
 * cents left returns an empty read with no call. A refused or unreadable result is reported and returns an empty read.
 */
export async function readInspectionArchitecture(
	options: ReadInspectionArchitectureOptions,
): Promise<{ architecture: InspectionArchitecture; dollars: number; isArchitectureIncomplete?: boolean }> {
	// no cents left makes no call
	if (options.limitCents <= 0) {
		return { architecture: EMPTY_ARCHITECTURE, dollars: 0, isArchitectureIncomplete: true }
	}

	// one call with no tools and the output locked to the schema
	const { inspectionKind, litellmApiKey, treeEntries, snapshotFiles } = options
	const { output, stopReason, dollars } = await sendSchemaLockedInspectionCall({
		canSkipFailedInspectionRequest: true,
		inspectionKind,
		litellmApiKey,
		prompt: (await buildArchitectureReadPrompt(options)).prompt,
		outputSchema: inspectionArchitecture,
		signal: options.signal,
	})

	// An unreadable architecture leaves the map empty.
	if (!output) {
		reportError(new Error(`the architecture read returned no map: ${stopReason}`), "inspection")
		return { architecture: EMPTY_ARCHITECTURE, dollars, isArchitectureIncomplete: true }
	}
	const treePaths = new Set(treeEntries.map((treeEntry) => treeEntry.path))
	const checkedArchitecture = toCheckedArchitecture(output, { snapshotFiles, treePaths })

	// redact manifest and README secrets from the architecture
	const secretValues =
		inspectionKind === "security" || inspectionKind === "performance"
			? findSecretValues(toManifestText(snapshotFiles))
			: null
	return {
		architecture: secretValues ? toRedactedArchitecture(checkedArchitecture, secretValues) : checkedArchitecture,
		dollars,
	}
}

/**
 * Returns the architecture read with the given secret values, and each secret-shaped value, redacted in its texts.
 */
function toRedactedArchitecture(
	unredactedArchitecture: InspectionArchitecture,
	secretValues: string[],
): InspectionArchitecture {
	// each component's role, each edge's label and each risk place's description
	const redactArchitectureText = (architectureText: string): string =>
		redactSecretValues(architectureText, secretValues)
	return {
		...unredactedArchitecture,
		components: unredactedArchitecture.components.map((architectureComponent) => ({
			...architectureComponent,
			role: redactArchitectureText(architectureComponent.role),
		})),
		edges: unredactedArchitecture.edges.map((architectureEdge) => ({
			...architectureEdge,
			label: redactArchitectureText(architectureEdge.label),
		})),
		riskPlaces: unredactedArchitecture.riskPlaces.map((architectureRiskPlace) => ({
			...architectureRiskPlace,
			description: redactArchitectureText(architectureRiskPlace.description),
		})),
	}
}

/**
 * Returns the risk places whose path the commit's tree holds.
 */
function toTreeRiskPlaces(riskPlaces: RiskPlace[], treePaths: Set<string>): RiskPlace[] {
	return riskPlaces.filter((place) => treePaths.has(place.path))
}

/**
 * Returns the architecture read with each component's file paths in the snapshot alone, a component with none left
 * dropped with its edges and its place in a group, an empty group dropped, and each risk place's path in the tree.
 */
function toCheckedArchitecture(
	architecture: InspectionArchitecture,
	{ snapshotFiles, treePaths }: { snapshotFiles: Map<string, string>; treePaths: Set<string> },
): InspectionArchitecture {
	// the components with a file path left in the snapshot
	const components = architecture.components.flatMap((component) => {
		const filePaths = component.filePaths.filter((filePath) => snapshotFiles.has(filePath))
		return filePaths.length ? [{ ...component, filePaths }] : []
	})
	const componentNames = new Set(components.map((component) => component.name))

	// the edges and groups that name kept components, in the order returned
	const edges = architecture.edges.filter((edge) => componentNames.has(edge.from) && componentNames.has(edge.to))
	const groups = architecture.groups.flatMap((group) => {
		const groupComponentNames = group.componentNames.filter((name) => componentNames.has(name))
		return groupComponentNames.length ? [{ ...group, componentNames: groupComponentNames }] : []
	})
	return { components, edges, groups, riskPlaces: toTreeRiskPlaces(architecture.riskPlaces, treePaths) }
}

/**
 * Builds the architecture read's prompt: the tree listing, the manifests and READMEs, the findings, the risk places in
 * the tree, and the field notes block, each fenced.
 */
export async function buildArchitectureReadPrompt({
	inspectionKind,
	treeEntries,
	snapshotFiles,
	findings,
	riskPlaces,
	fieldNotes = [],
	repository,
}: Omit<ReadInspectionArchitectureOptions, "limitCents" | "litellmApiKey">): Promise<BuiltPrompt> {
	// the tree listing in path order, limited, with each file's size
	const sortedEntries = treeEntries.toSorted((a, b) => a.path.localeCompare(b.path))
	const treeLines = sortedEntries.slice(0, MAX_TREE_ENTRIES).map((treeEntry) => `${treeEntry.path} ${treeEntry.size}`)
	const hiddenCount = sortedEntries.length - treeLines.length
	const treeListing = [...treeLines, ...(hiddenCount > 0 ? [`and ${hiddenCount} more files`] : [])].join("\n")

	// the findings and the risk places in the tree, one line each
	const treePaths = new Set(treeEntries.map((treeEntry) => treeEntry.path))
	const findingLines = findings.map(
		(finding) =>
			`${finding.filePath} ${finding.symbolName} ${finding.findingType} (${INSPECTION_SUBJECT_NAMES[toInspectionFindingSubject(finding)]}) ${finding.impact}: ${finding.mechanism}`,
	)
	const riskPlaceLines = [
		...new Set(toTreeRiskPlaces(riskPlaces, treePaths).map((place) => `${place.path}: ${place.description}`)),
	]

	// the template and the field notes block, empty for a Topic with none
	const [{ template, name, registryPrompt }, fieldNotesBlock] = await Promise.all([
		fetchPromptTemplate("inspection-architecture-read"),
		writeInspectionFieldNotesBlock(fieldNotes),
	])

	// the files as a model may read them
	const modelFiles = redactInspectionModelFiles({
		inspectionKind,
		selectionFiles: snapshotFiles,
		snapshotFiles,
		repository,
	})

	// every repository and model value fenced, and the block fenced by its own writer
	const untrustedValues = {
		treeListing,
		manifests: toManifestText(modelFiles),
		findings: findingLines.join("\n") || "none",
		riskPlaces: riskPlaceLines.join("\n") || "none",
	}
	const trustedValues = { inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind], fieldNotesBlock }
	const prompt = writePrompt(template, untrustedValues, trustedValues)
	return { prompt, name, registryPrompt }
}

// the snapshot's manifests and READMEs, the shallowest first, each with its path and limited in length
function toManifestText(snapshotFiles: Map<string, string>): string {
	// the manifest and README paths, root first
	const manifestPaths = [...snapshotFiles.keys()]
		.filter(
			(filePath) =>
				MANIFEST_FILE_NAMES.has(filePath.split("/").at(-1) ?? "") ||
				[isDotnetManifest, isRubyManifest, isReadmePath].some((isManifest) => isManifest(filePath)),
		)
		.toSorted((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
		.slice(0, MAX_MANIFEST_FILES)

	// each file under its path
	const manifestTexts = manifestPaths.map(
		(path) => `${path}:\n${(snapshotFiles.get(path) ?? "").slice(0, MAX_MANIFEST_CHARACTERS)}`,
	)
	return manifestTexts.join("\n\n") || "none"
}

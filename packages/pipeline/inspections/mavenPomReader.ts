// read the parents and the BOMs of one build from the repository if it holds them, else from Maven Central
import { posix } from "node:path"
import { setImmediate as waitForOtherJobs } from "node:timers/promises"
import type { MavenPom, SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import type { MavenCentralRead, MavenCentralReader } from "./mavenCentralReader"
import { type MavenModel, type ModelProperties, mergeMavenLineage } from "./mavenPomModel"
import { isPublishedPom, type MavenArtifact, type MavenCoordinate, toMavenPackageName } from "./mavenRegistry"
import { isExactMavenVersion } from "./mavenVersions"

// how many published POMs one build can need, and how many levels its parents and imports can run deep
export const MAX_PUBLISHED_POMS = 350
export const MAX_POM_LEVELS = 10
// how many rows the Maven modules or the Gradle projects of one snapshot can take over from parents, BOMs, root build
// files and version catalogs. each module and each project reads an inherited row anew
const MAX_INHERITED_ROWS = 10_000_000

const POM_LIMIT_REASON = `This build reads more than ${MAX_PUBLISHED_POMS} parents and BOMs, so Carl stopped before one of them decided the version.`
export const POM_LEVEL_REASON = `This build’s parents and BOMs run more than ${MAX_POM_LEVELS} levels deep, so Carl stopped before one of them decided the version.`
/** Why a build file or a BOM is left out once a snapshot's build files passed a row limit. */
export const ROW_LIMIT_REASON =
	"The build files of this repository list more packages and properties than Carl reads, so Carl stopped before the rest."

type ReadModelOptions = {
	mavenPom: MavenPom
	// how many parents and imports lie between the POM and the build file that needs it
	pomLevel: number
	propertyOverrides?: ModelProperties[]
}

export type MavenPomReader = {
	// a coordinate of the repository's own modules is no package
	isRepositoryArtifact: (mavenArtifact: MavenArtifact) => boolean
	readModel: (options: ReadModelOptions) => Promise<MavenModel>
	readBom: (bomCoordinate: MavenCoordinate) => Promise<MavenCentralRead<MavenPom>>
	addInheritedRows: (rowCount: number) => void
	isRowLimitReached: () => boolean
}

/** The readers of a snapshot's builds. They count the rows that every build inherits together. */
export type MavenPomReaders = {
	// the reader that the modules of one build share, by the build's root folder
	toPomReader: (buildRootFolder: string) => MavenPomReader
	isRowLimitReached: () => boolean
}

type MavenPomReadersOptions = {
	packageManifests: SourceReaderPackageManifest[]
	mavenCentralReader: MavenCentralReader
}

/**
 * Creates the readers of a snapshot's builds. A POM that several modules of one build need counts once.
 */
export function createMavenPomReaders({
	packageManifests,
	mavenCentralReader,
}: MavenPomReadersOptions): MavenPomReaders {
	// index the repository's POMs once, by their paths and by the artifacts that they build
	const mavenPoms = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "mavenPom")
	const snapshotRead: SnapshotRead = {
		pomsByPath: new Map(mavenPoms.map((mavenPom) => [mavenPom.path, mavenPom])),
		pomsByName: new Map(mavenPoms.map((mavenPom) => [toPomPackageName(mavenPom), mavenPom])),
		mavenCentralReader,
		unreadPomReasons: new Map(),
		inheritedRowCount: 0,
	}

	// create each build's reader once
	const pomReaders = new Map<string, MavenPomReader>()
	return {
		toPomReader: (buildRootFolder) =>
			pomReaders.getOrInsertComputed(buildRootFolder, () => createMavenPomReader(snapshotRead)),
		isRowLimitReached: () => isRowLimitReached(snapshotRead),
	}
}

// what the builds of one snapshot share
type SnapshotRead = {
	pomsByPath: Map<string, MavenPom>
	pomsByName: Map<string, MavenPom>
	mavenCentralReader: MavenCentralReader
	// why a published POM could not be read, by the POM's name
	unreadPomReasons: Map<string, string>
	inheritedRowCount: number
}

function isRowLimitReached({ inheritedRowCount }: SnapshotRead): boolean {
	return inheritedRowCount > MAX_INHERITED_ROWS
}

function createMavenPomReader(snapshotRead: SnapshotRead): MavenPomReader {
	const { pomsByPath, pomsByName, mavenCentralReader, unreadPomReasons } = snapshotRead
	const publishedPomNames = new Set<string>()
	const addInheritedRows = (rowCount: number): void => {
		snapshotRead.inheritedRowCount += rowCount
	}

	const readPublishedPom = async (mavenCoordinate: MavenCoordinate): Promise<MavenCentralRead<MavenPom>> => {
		// name the POM, and ask for no version that a build file leaves open
		const packageName = toMavenPackageName(mavenCoordinate)
		const pomName = `${packageName} ${mavenCoordinate.version}`
		if (!isExactMavenVersion(mavenCoordinate.version)) {
			return { packageCoverageReason: `Couldn’t resolve the version of ${packageName}.` }
		}

		// ask once for a parent or a BOM that cannot be read. every module of every build can need it
		const unreadPomReason = unreadPomReasons.get(pomName)
		if (unreadPomReason) {
			return { packageCoverageReason: unreadPomReason }
		}

		// count each POM once, and ask for no new one past the limit
		if (!publishedPomNames.has(pomName) && publishedPomNames.size >= MAX_PUBLISHED_POMS) {
			return { packageCoverageReason: POM_LIMIT_REASON }
		}
		publishedPomNames.add(pomName)
		const releaseRead = await mavenCentralReader.readRelease(mavenCoordinate)
		if ("mavenDocument" in releaseRead) {
			return { mavenDocument: releaseRead.mavenDocument.mavenPom }
		}

		// name the POM that a version waits for
		const packageCoverageReason = `Couldn’t read ${pomName}. ${releaseRead.packageCoverageReason}`
		unreadPomReasons.set(pomName, packageCoverageReason)
		return { packageCoverageReason }
	}

	// a POM of the repository comes before the published one if it can have the version
	const readPom = async (
		repositoryPom: MavenPom | undefined,
		mavenCoordinate: MavenCoordinate,
	): Promise<MavenCentralRead<MavenPom>> =>
		repositoryPom && canHaveVersion(repositoryPom, mavenCoordinate.version)
			? { mavenDocument: repositoryPom }
			: readPublishedPom(mavenCoordinate)

	const readParent: ReadParent = async (
		childPom,
		{ groupId, artifactId, relativePath, version: parentVersion = "" },
	) => {
		// only a POM of the repository can have a parent there
		const parentCoordinate = { groupId, artifactId, version: parentVersion }
		if (isPublishedPom(childPom)) {
			return readPublishedPom(parentCoordinate)
		}

		// use the file that the relativePath names if it is the parent, else the module with the parent's name
		const parentName = toMavenPackageName(parentCoordinate)
		const nearPom = listParentPaths(childPom.path, relativePath)
			.map((parentPath) => pomsByPath.get(parentPath))
			.find((parentPom) => !!parentPom)
		const isNearPomParent = !!nearPom && toPomPackageName(nearPom) === parentName
		return readPom(isNearPomParent ? nearPom : pomsByName.get(parentName), parentCoordinate)
	}

	return {
		isRepositoryArtifact: (mavenArtifact) => pomsByName.has(toMavenPackageName(mavenArtifact)),
		readBom: async (bomCoordinate) =>
			isRowLimitReached(snapshotRead)
				? { packageCoverageReason: ROW_LIMIT_REASON }
				: readPom(pomsByName.get(toMavenPackageName(bomCoordinate)), bomCoordinate),
		readModel: async ({ mavenPom, pomLevel, propertyOverrides }) => {
			// let the worker's other jobs run. the models of a large build take seconds
			await waitForOtherJobs()
			const lineageRead = await readLineage({ mavenPom, pomLevel, readParent })
			for (const { properties: pomProperties, managedDependencies } of lineageRead.pomLineage) {
				addInheritedRows(pomProperties.length + managedDependencies.length)
			}
			return mergeMavenLineage({ ...lineageRead, propertyOverrides })
		},
		addInheritedRows,
		isRowLimitReached: () => isRowLimitReached(snapshotRead),
	}
}

type ReadParent = (
	childPom: MavenPom,
	pomParent: NonNullable<MavenPom["parent"]>,
) => Promise<MavenCentralRead<MavenPom>>

// follow the parents of a POM until one names no parent, cannot be read or lies too deep
async function readLineage({
	mavenPom,
	pomLevel,
	readParent,
}: Pick<ReadModelOptions, "mavenPom" | "pomLevel"> & { readParent: ReadParent }): Promise<{
	pomLineage: MavenPom[]
	unreadParentReason?: string
}> {
	const pomLineage = [mavenPom]
	let childPom = mavenPom
	while (childPom.parent) {
		// count the POMs above this one and the BOM imports that led to it
		if (pomLevel + pomLineage.length > MAX_POM_LEVELS) {
			return { pomLineage, unreadParentReason: POM_LEVEL_REASON }
		}

		// keep the POMs below a parent that cannot be read
		const parentRead = await readParent(childPom, childPom.parent)
		if ("packageCoverageReason" in parentRead) {
			return { pomLineage, unreadParentReason: parentRead.packageCoverageReason }
		}

		// go on from the parent
		childPom = parentRead.mavenDocument
		pomLineage.push(childPom)
	}
	return { pomLineage }
}

// the name of the artifact that a repository POM builds. a module with no group takes its parent's
function toPomPackageName({ groupId, artifactId = "", parent: pomParent }: MavenPom): string {
	return toMavenPackageName({ groupId: groupId ?? pomParent?.groupId ?? "", artifactId })
}

// a build that asks for another version takes the published POM. a version with a property can be any version
function canHaveVersion({ version: writtenVersion, parent: pomParent }: MavenPom, requestedVersion: string): boolean {
	const pomVersion = writtenVersion ?? pomParent?.version ?? ""
	return pomVersion === requestedVersion || !isExactMavenVersion(pomVersion) || !isExactMavenVersion(requestedVersion)
}

// a relativePath names the file itself or the pom.xml of a folder. an empty one names no file
function listParentPaths(pomPath: string, relativePath = "../pom.xml"): string[] {
	const parentPath = posix.join(posix.dirname(pomPath), relativePath)
	return relativePath ? [parentPath, posix.join(parentPath, "pom.xml")] : []
}

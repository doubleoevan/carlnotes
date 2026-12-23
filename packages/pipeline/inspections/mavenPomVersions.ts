// decide the versions that a Maven build manages. the POM and its parents come first, then each BOM that they import
import {
	type DeclarationLine,
	type ManagedDependency,
	type MavenModel,
	type ModelProperties,
	type PropertyModel,
	resolveModelText,
} from "./mavenPomModel"
import { MAX_POM_LEVELS, type MavenPomReader, POM_LEVEL_REASON } from "./mavenPomReader"
import { type MavenCoordinate, toMavenPackageName } from "./mavenRegistry"
import { isExactMavenVersion } from "./mavenVersions"

/** Why a version stays unknown if no line, parent or BOM names one exact version. */
export const INEXACT_VERSION_REASON = "The build files don’t name one exact version of this package."

/** The parent or the BOM that a build takes a version from, and the property that a build can set to change it. */
export type VersionManager = {
	managerKind: "parent" | "bom"
	packageName: string
	packageVersion: string
	versionPropertyName?: string
}

/** The first line of the declaration that decides a version. A parent or a BOM decides each version it manages. */
export type VersionDeclaration = DeclarationLine & { versionManager?: VersionManager }

/** A version with the declaration that decides it, or why the version stays unknown. */
export type VersionDecision =
	| { packageVersion: string; versionDeclaration: VersionDeclaration }
	| { packageCoverageReason: string }

type DecideVersionsOptions = {
	pomReader: MavenPomReader
	// the dependencies that name no version, by toManagementKey
	managementKeys: Iterable<string>
}

type DecideModelVersionsOptions = DecideVersionsOptions & { mavenModel: MavenModel }

/**
 * Decides the version of each dependency that a module leaves to its management.
 */
export async function decideModelVersions({
	pomReader,
	managementKeys,
	mavenModel,
}: DecideModelVersionsOptions): Promise<Map<string, VersionDecision>> {
	const versionWalk = startVersionWalk({ pomReader, managementKeys })
	await walkModel(versionWalk, { mavenModel, pomLevel: 0 })
	return versionWalk.versionDecisions
}

/** A BOM with the declaration that decides its version, or why the BOM is unknown. */
export type GradleBom =
	| { bomCoordinate: MavenCoordinate; declaredAt: DeclarationLine }
	| { packageCoverageReason: string }

type DecideBomVersionsOptions = DecideVersionsOptions & {
	// a BOM decides nothing that an earlier one decided
	gradleBoms: GradleBom[]
	propertyOverrides?: ModelProperties[]
}

/**
 * Decides the versions that a Gradle build takes from its BOMs. A dependency that no BOM manages has no decision.
 */
export async function decideBomVersions({
	pomReader,
	managementKeys,
	gradleBoms,
	propertyOverrides,
}: DecideBomVersionsOptions): Promise<Map<string, VersionDecision>> {
	const versionWalk = startVersionWalk({ pomReader, managementKeys, propertyOverrides })
	for (const gradleBom of gradleBoms) {
		// an unknown BOM could manage any version that is still open
		if ("packageCoverageReason" in gradleBom) {
			closeOpenKeys(versionWalk, gradleBom.packageCoverageReason)
			break
		}

		// walk the BOM for the versions that are still open
		const { bomCoordinate, declaredAt } = gradleBom
		await walkBom(versionWalk, {
			bomCoordinate,
			versionDeclaration: toBomDeclaration(declaredAt, bomCoordinate),
			pomLevel: 1,
		})
	}
	return versionWalk.versionDecisions
}

// the properties of a build file, and the parent that a POM can have
type VersionSource = PropertyModel & Partial<Pick<MavenModel, "publishedParent" | "unreadParentReason">>

/**
 * Decides one version that a build file writes, on a dependency or on a managed entry.
 */
export function decideWrittenVersion(
	versionSource: VersionSource,
	{ version: writtenVersion, declaredAt }: Pick<ManagedDependency, "version" | "declaredAt">,
	importDeclaration?: VersionDeclaration,
): VersionDecision {
	const resolvedVersion = writtenVersion ? resolveModelText(versionSource, writtenVersion) : undefined
	if (!resolvedVersion) {
		return { packageCoverageReason: versionSource.unreadParentReason ?? INEXACT_VERSION_REASON }
	}
	// a range or a word such as LATEST names no version
	const packageVersion = resolvedVersion.text
	if (!isExactMavenVersion(packageVersion)) {
		return { packageCoverageReason: INEXACT_VERSION_REASON }
	}

	// a declaration of the repository decides the version, else the parent or the BOM that brings the entry in
	const versionDeclaration =
		resolvedVersion.decidedAt ?? declaredAt ?? toParentDeclaration(versionSource, writtenVersion) ?? importDeclaration
	return versionDeclaration ? { packageVersion, versionDeclaration } : { packageCoverageReason: INEXACT_VERSION_REASON }
}

type VersionWalk = {
	pomReader: MavenPomReader
	openKeys: Set<string>
	versionDecisions: Map<string, VersionDecision>
	visitedBomNames: Set<string>
	propertyOverrides?: ModelProperties[]
}

function startVersionWalk({
	pomReader,
	managementKeys,
	propertyOverrides,
}: Omit<DecideBomVersionsOptions, "gradleBoms">): VersionWalk {
	// a build with many platforms starts a walk for each one
	const openKeys = new Set(managementKeys)
	pomReader.addInheritedRows(openKeys.size)
	return {
		pomReader,
		openKeys,
		versionDecisions: new Map(),
		visitedBomNames: new Set(),
		propertyOverrides,
	}
}

type WalkModelOptions = { mavenModel: MavenModel; pomLevel: number; importDeclaration?: VersionDeclaration }

async function walkModel(
	versionWalk: VersionWalk,
	{ mavenModel, pomLevel, importDeclaration }: WalkModelOptions,
): Promise<void> {
	// an entry of the POM or of a parent wins over every import
	for (const managementKey of versionWalk.openKeys.intersection(mavenModel.managedDependencies)) {
		const managedDependency = mavenModel.managedDependencies.get(managementKey)
		if (managedDependency?.version) {
			versionWalk.versionDecisions.set(
				managementKey,
				decideWrittenVersion(mavenModel, managedDependency, importDeclaration),
			)
			versionWalk.openKeys.delete(managementKey)
		}
	}

	// a parent that was not read could manage any version that is still open
	if (mavenModel.unreadParentReason) {
		closeOpenKeys(versionWalk, mavenModel.unreadParentReason)
	}
	for (const bomImport of mavenModel.bomImports) {
		// stop at the BOM that decides the last open version
		if (!versionWalk.openKeys.size) {
			return
		}
		const bomDecision = decideWrittenVersion(mavenModel, bomImport, importDeclaration)
		if ("packageCoverageReason" in bomDecision) {
			closeOpenKeys(versionWalk, `Couldn’t resolve the version of ${toMavenPackageName(bomImport)}.`)
			return
		}

		// a BOM whose version no declaration of the repository decides keeps the outer parent or BOM as its manager
		const { packageVersion: bomVersion, versionDeclaration } = bomDecision
		const bomCoordinate = { groupId: bomImport.groupId, artifactId: bomImport.artifactId, version: bomVersion }
		await walkBom(versionWalk, {
			bomCoordinate,
			versionDeclaration: versionDeclaration.versionManager
				? versionDeclaration
				: toBomDeclaration(versionDeclaration, bomCoordinate),
			pomLevel: pomLevel + 1,
		})
	}
}

type WalkBomOptions = { bomCoordinate: MavenCoordinate; versionDeclaration: VersionDeclaration; pomLevel: number }

async function walkBom(
	versionWalk: VersionWalk,
	{ bomCoordinate, versionDeclaration, pomLevel }: WalkBomOptions,
): Promise<void> {
	// a second visit to a BOM decides nothing new
	const bomName = `${toMavenPackageName(bomCoordinate)} ${bomCoordinate.version}`
	if (!versionWalk.openKeys.size || versionWalk.visitedBomNames.has(bomName)) {
		return
	}
	versionWalk.visitedBomNames.add(bomName)

	// a BOM that was not read could manage any version that is still open
	const { pomReader, propertyOverrides } = versionWalk
	const bomRead =
		pomLevel > MAX_POM_LEVELS ? { packageCoverageReason: POM_LEVEL_REASON } : await pomReader.readBom(bomCoordinate)
	if ("packageCoverageReason" in bomRead) {
		closeOpenKeys(versionWalk, bomRead.packageCoverageReason)
		return
	}

	// what no declaration of the repository decides inside the BOM cites the line that names the BOM
	const mavenModel = await pomReader.readModel({ mavenPom: bomRead.mavenDocument, pomLevel, propertyOverrides })
	await walkModel(versionWalk, { mavenModel, pomLevel, importDeclaration: versionDeclaration })
}

function closeOpenKeys({ openKeys, versionDecisions }: VersionWalk, packageCoverageReason: string): void {
	for (const managementKey of openKeys) {
		versionDecisions.set(managementKey, { packageCoverageReason })
	}
	openKeys.clear()
}

function toParentDeclaration(
	{ publishedParent }: VersionSource,
	writtenVersion?: string,
): VersionDeclaration | undefined {
	if (!publishedParent) {
		return undefined
	}
	// a child of the parent can set the property that the entry reads its version from
	const versionPropertyName = writtenVersion?.match(/^\$\{([^${}]+)\}$/)?.[1]
	const { declaredAt, version: parentVersion, ...parentArtifact } = publishedParent
	return {
		...declaredAt,
		versionManager: {
			managerKind: "parent",
			packageName: toMavenPackageName(parentArtifact),
			packageVersion: parentVersion,
			versionPropertyName,
		},
	}
}

function toBomDeclaration({ filePath, line }: DeclarationLine, bomCoordinate: MavenCoordinate): VersionDeclaration {
	const packageName = toMavenPackageName(bomCoordinate)
	return { filePath, line, versionManager: { managerKind: "bom", packageName, packageVersion: bomCoordinate.version } }
}

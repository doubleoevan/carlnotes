// read the packages that each pom.xml declares, at the versions that Maven decides
import { posix } from "node:path"
import { MANIFEST_PARSE_FAILURE_REASON } from "@carlnotes/contracts/inspectionPackageChanges"
import type { MavenPom } from "@carlnotes/contracts/sourceReaderManifests"
import { listFolderChain } from "./folderChain"
import {
	type AddJvmDependencyOptions,
	addInheritedPackages,
	addJvmDependency,
	isPackageLimitReached,
	type JvmDependencies,
	type JvmDependencyRead,
	type JvmWorkspace,
	type ReadJvmDependenciesOptions,
	toJvmWorkspace,
} from "./jvmDependencyRows"
import {
	type DeclarationLine,
	type ManagedDependency,
	type MavenModel,
	resolveDependency,
	resolveModelText,
	toManagementKey,
} from "./mavenPomModel"
import { createMavenPomReaders, type MavenPomReader } from "./mavenPomReader"
import { decideModelVersions, decideWrittenVersion } from "./mavenPomVersions"
import { toMavenPackageName } from "./mavenRegistry"
import { ROW_LIMIT_REASON, toDeclarationGap } from "./packageCoverage"

// the scopes that put a package on no classpath that ships. a system package is a file on one machine
const UNREAD_SCOPES = new Set(["test", "system"])

// the properties that set the Java release of a build, in the order that decides
const JAVA_RELEASE_PROPERTIES = ["maven.compiler.release", "maven.compiler.target", "java.version"]

/**
 * Reads the direct dependencies of each Maven module, its parent and its BOMs.
 */
export async function readMavenDependencies({
	files,
	packageManifests,
	mavenCentralReader,
}: ReadJvmDependenciesOptions): Promise<JvmDependencies> {
	// start with no package read
	const mavenPoms = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "mavenPom")
	const pomsByPath = new Map(mavenPoms.map((mavenPom) => [mavenPom.path, mavenPom]))
	const { toPomReader, isRowLimitReached } = createMavenPomReaders({ packageManifests, mavenCentralReader })
	const mavenDependencies: JvmDependencyRead = {
		dependencies: new Map(),
		unknownVersionKeys: new Set(),
		inheritedWorkspaces: new Map(),
		packageCoverageGaps: [],
		inheritedPackages: [],
	}
	for (const filePath of [...files.keys()].filter((path) => posix.basename(path) === "pom.xml")) {
		// report each file that the source reader could not read and each file past a row limit
		const modulePom = pomsByPath.get(filePath)
		if (!modulePom || isRowLimitReached() || isPackageLimitReached(mavenDependencies)) {
			const packageCoverageReason = modulePom ? ROW_LIMIT_REASON : MANIFEST_PARSE_FAILURE_REASON
			mavenDependencies.packageCoverageGaps.push({ filePath, packageCoverageReason })
			continue
		}

		// the modules of one build share the POMs that they need
		const workspace = posix.dirname(filePath)
		const buildRootFolder = findBuildRootFolder(files, workspace)
		const pomReader = toPomReader(buildRootFolder)
		const mavenModel = await pomReader.readModel({ mavenPom: modulePom, pomLevel: 0 })

		// a module takes over the dependencies of its parents in the repository
		const parentPoms = mavenModel.repositoryParentPaths.flatMap((parentPath) => pomsByPath.get(parentPath) ?? [])
		const parentWorkspaces = parentPoms.map(({ path }) => ({ workspace: posix.dirname(path) }))
		mavenDependencies.inheritedWorkspaces.set(workspace, parentWorkspaces)
		await addModuleDependencies(mavenDependencies, {
			modulePom,
			parentPoms,
			pomReader,
			mavenModel,
			jvmWorkspace: toJvmWorkspace({
				files,
				packageManager: "maven",
				workspace,
				buildRootFolder,
				javaRelease: findJavaRelease(mavenModel),
			}),
		})
	}
	return addInheritedPackages(mavenDependencies)
}

// the highest folder above a module that has a pom.xml
function findBuildRootFolder(files: Map<string, string>, workspaceFolder: string): string {
	return listFolderChain(workspaceFolder).findLast((folder) => files.has(posix.join(folder, "pom.xml"))) ?? "."
}

type MavenModule = {
	modulePom: MavenPom
	// the parents that the repository holds, nearest first
	parentPoms: MavenPom[]
	pomReader: MavenPomReader
	mavenModel: MavenModel
	jvmWorkspace: JvmWorkspace
}

// a dependency that names its package, on a line of the repository
type ModulePackage = ManagedDependency & { declaredAt: DeclarationLine }

async function addModuleDependencies(mavenDependencies: JvmDependencyRead, mavenModule: MavenModule): Promise<void> {
	// decide the versions that the module leaves to its parents and BOMs
	const { modulePom, pomReader, mavenModel, jvmWorkspace } = mavenModule
	const modulePackages = listModulePackages(mavenDependencies, mavenModule)
	const inheritedPackages = listInheritedPackages(mavenModule, modulePackages)
	const unversionedPackages = [...modulePackages, ...inheritedPackages].filter(
		({ version: packageVersion }) => !packageVersion,
	)
	const managementKeys = unversionedPackages.map(toManagementKey)
	const versionDecisions = await decideModelVersions({ pomReader, mavenModel, managementKeys })

	// a dependency's own version decides first
	const toDependencyOptions = (modulePackage: ModulePackage): AddJvmDependencyOptions => ({
		jvmWorkspace,
		packageName: toMavenPackageName(modulePackage),
		declaredAt: modulePackage.declaredAt,
		versionDecision: modulePackage.version
			? decideWrittenVersion(mavenModel, modulePackage)
			: versionDecisions.get(toManagementKey(modulePackage)),
	})
	for (const modulePackage of modulePackages) {
		addJvmDependency(mavenDependencies, toDependencyOptions(modulePackage))
	}

	// keep the packages of the parents until their own rows are read. a gap names the module's own file
	for (const inheritedPackage of inheritedPackages) {
		const declaredAt = { filePath: modulePom.path }
		mavenDependencies.inheritedPackages.push({ ...toDependencyOptions(inheritedPackage), declaredAt })
	}

	// the parent and the BOMs are packages too. they hold no class
	for (const managerPackage of listManagerPackages(mavenModule)) {
		addJvmDependency(mavenDependencies, {
			jvmWorkspace,
			packageName: toMavenPackageName(managerPackage),
			declaredAt: managerPackage.declaredAt,
			versionDecision: decideWrittenVersion(mavenModel, managerPackage),
			isParentOrBom: true,
		})
	}
}

// list what the parents declare if the module sets a version, a property or a managed entry. nothing else changes it
function listInheritedPackages(mavenModule: MavenModule, modulePackages: ModulePackage[]): ModulePackage[] {
	const { modulePom, parentPoms, pomReader } = mavenModule
	if (!modulePom.version && !modulePom.properties.length && !modulePom.managedDependencies.length) {
		return []
	}

	// the nearest declaration wins. each parent reports the gaps of its own rows
	const nearestPackages = new Map(
		modulePackages.map((modulePackage) => [toManagementKey(modulePackage), modulePackage]),
	)
	const inheritedPackages: ModulePackage[] = []
	for (const parentPom of parentPoms) {
		pomReader.addInheritedRows(parentPom.dependencies.length)

		// keep a package that no nearer file declares
		for (const parentPackage of listModulePackages(
			{ packageCoverageGaps: [] },
			{ ...mavenModule, modulePom: parentPom },
		)) {
			if (nearestPackages.getOrInsert(toManagementKey(parentPackage), parentPackage) === parentPackage) {
				inheritedPackages.push(parentPackage)
			}
		}
	}
	return inheritedPackages
}

function listModulePackages(
	{ packageCoverageGaps }: Pick<JvmDependencies, "packageCoverageGaps">,
	{ modulePom, pomReader, mavenModel }: MavenModule,
): ModulePackage[] {
	const modulePackages = new Map<string, ModulePackage>()
	for (const mavenDependency of modulePom.dependencies) {
		// a name that a property leaves open cannot be looked up
		const declaredAt = { filePath: modulePom.path, line: mavenDependency.line }
		const resolvedDependency = resolveDependency(mavenModel, mavenDependency)
		if (!resolvedDependency) {
			const packageCoverageReason = "Couldn’t resolve the name of this dependency."
			packageCoverageGaps.push(toDeclarationGap({ declaredAt, packageCoverageReason }))
			continue
		}

		// Maven takes the last of two declarations of one package, even if it has another version or scope
		modulePackages.set(toManagementKey(resolvedDependency), { ...resolvedDependency, declaredAt })
	}

	// leave out a module of the repository and a test dependency. a managed entry can set the scope
	return [...modulePackages].flatMap(([managementKey, modulePackage]) => {
		const managedScope = mavenModel.managedDependencies.get(managementKey)?.scope
		const isUnread = UNREAD_SCOPES.has(modulePackage.scope ?? managedScope ?? "compile")
		return isUnread || pomReader.isRepositoryArtifact(modulePackage) ? [] : [modulePackage]
	})
}

// the parent outside the repository and the BOMs that this module's own file names
function listManagerPackages({
	modulePom,
	pomReader,
	mavenModel,
}: MavenModule): (Pick<ManagedDependency, "groupId" | "artifactId" | "version"> & { declaredAt: DeclarationLine })[] {
	const { publishedParent, bomImports } = mavenModel
	return [...(publishedParent ? [publishedParent] : []), ...bomImports].flatMap(({ declaredAt, ...managerPackage }) =>
		declaredAt?.filePath === modulePom.path && !pomReader.isRepositoryArtifact(managerPackage)
			? [{ ...managerPackage, declaredAt }]
			: [],
	)
}

function findJavaRelease(mavenModel: MavenModel): number | undefined {
	for (const propertyName of JAVA_RELEASE_PROPERTIES) {
		// 1.8 is the old name of release 8
		const releaseText = resolveModelText(mavenModel, `\${${propertyName}}`)?.text.replace(/^1\./, "")
		if (releaseText && /^\d+$/.test(releaseText)) {
			return Number(releaseText)
		}
	}
	return undefined
}

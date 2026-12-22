// read the modules that each go.mod requires at the versions that go.sum confirms
import { posix } from "node:path"
import { MANIFEST_PARSE_FAILURE_REASON, type PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import type { PackageDependency } from "./packageDependencies"
import { listFolderChain } from "./packageManifestPaths"
import { compareGoVersions } from "./packageVersions"

type GoModManifest = Extract<SourceReaderPackageManifest, { manifestKind: "goMod" }>

type ReadGoDependenciesOptions = {
	files: Map<string, string>
	packageManifests: SourceReaderPackageManifest[]
}

type GoDependencies = { dependencies: PackageDependency[]; packageCoverageGaps: PackageCoverageGap[] }

// the commands that check a Go module. every Go module has these commands without a declaration
const GO_CHECK_COMMANDS = ["go build ./...", "go test ./..."]

/**
 * Reads each module's direct requirements. A module of this repository and an indirect requirement are left out.
 */
export function readGoDependencies({ files, packageManifests }: ReadGoDependenciesOptions): GoDependencies {
	const goModFiles = packageManifests.filter((packageManifest) => packageManifest.manifestKind === "goMod")
	const localModulePaths = new Set(goModFiles.map(({ modulePath }) => modulePath))
	const goDependencies: GoDependencies = { dependencies: [], packageCoverageGaps: [] }
	for (const filePath of files.keys()) {
		if (posix.basename(filePath) !== "go.mod") {
			continue
		}

		// a go.mod with no module line names nothing
		const goModFile = goModFiles.find(({ path }) => path === filePath)
		if (!goModFile?.modulePath) {
			goDependencies.packageCoverageGaps.push({
				filePath,
				packageCoverageReason: MANIFEST_PARSE_FAILURE_REASON,
			})
			continue
		}

		// read the module's requirements against the sums and the Go version that apply to the module
		const workspaceFolder = posix.dirname(filePath)
		addModuleDependencies(goDependencies, {
			goModFile,
			workspaceFolder,
			localModulePaths,
			confirmedVersions: readConfirmedVersions(files, workspaceFolder),
			goVersion: findGoVersion(goModFile, workspaceFolder, packageManifests),
		})
	}
	return goDependencies
}

type ModuleOptions = {
	goModFile: GoModManifest
	workspaceFolder: string
	localModulePaths: Set<string | undefined>
	confirmedVersions: Set<string>
	goVersion: string | undefined
}

function addModuleDependencies(
	{ dependencies, packageCoverageGaps }: GoDependencies,
	{ goModFile, workspaceFolder, localModulePaths, confirmedVersions, goVersion }: ModuleOptions,
): void {
	const filePath = goModFile.path
	for (const { packageName, version, indirect } of goModFile.requires) {
		// a replacement with no version is a folder. a module replaced by a folder is local
		const goModReplace = goModFile.replaces.find(
			(listedReplace) => listedReplace.packageName === packageName && (listedReplace.version ?? version) === version,
		)
		const isLocal = localModulePaths.has(packageName) || (goModReplace && !goModReplace.replacementVersion)
		if (indirect || isLocal) {
			continue
		}
		// a module that another module replaces leaves a gap. the replaced module's own releases do not apply
		if (goModReplace && goModReplace.replacement !== packageName) {
			packageCoverageGaps.push({
				packageName,
				filePath,
				packageCoverageReason: "Another module replaces this one, so its own releases don’t apply.",
			})
			continue
		}

		// go.sum names every version that the module was built with
		const installedPackageVersion = goModReplace?.replacementVersion ?? version
		if (!confirmedVersions.has(`${packageName} ${installedPackageVersion}`)) {
			packageCoverageGaps.push({
				packageName,
				filePath,
				packageCoverageReason: `Couldn’t confirm ${installedPackageVersion} in go.sum.`,
			})
			continue
		}
		// a release that needs a newer Go cannot be ruled out without the repository's own Go version
		if (!goVersion) {
			packageCoverageGaps.push({
				packageName,
				filePath,
				packageCoverageReason: "Couldn’t determine the Go version for compatibility checks.",
			})
		}
		dependencies.push({
			// identify the module and the version that the module was built with
			ecosystem: "go",
			packageName,
			installedPackageVersion,
			workspace: workspaceFolder,
			packageCallSites: [],
			// name the module's runtime and check commands
			goVersion,
			node: null,
			packageManager: "go",
			workspaceCheckCommands: GO_CHECK_COMMANDS,
			// a Go module has no peers. nothing here proves that the module is public
			peers: {},
			hasPublicPackageArchive: false,
		})
	}
}

// a workspace keeps the sums that its modules share in go.work.sum
function readConfirmedVersions(files: Map<string, string>, workspaceFolder: string): Set<string> {
	const sumTexts = [files.get(posix.join(workspaceFolder, "go.sum"))]
	for (const folder of listFolderChain(workspaceFolder)) {
		sumTexts.push(files.get(posix.join(folder, "go.work.sum")))
	}

	// a line holds the module, its version and a hash. a version that ends in /go.mod confirms the manifest alone
	const confirmedVersions = new Set<string>()
	for (const sumLine of sumTexts.join("\n").split("\n")) {
		const [modulePath, version, hash] = sumLine.trim().split(/\s+/)
		if (hash?.startsWith("h1:") && !version?.endsWith("/go.mod")) {
			confirmedVersions.add(`${modulePath} ${version}`)
		}
	}

	// every version that go.sum can prove
	return confirmedVersions
}

// the latest Go version that go.mod and each go.work at or above the module declare. that version builds the module
function findGoVersion(
	goModFile: GoModManifest,
	workspaceFolder: string,
	packageManifests: SourceReaderPackageManifest[],
): string | undefined {
	const goWorkPaths = new Set(listFolderChain(workspaceFolder).map((folder) => posix.join(folder, "go.work")))
	const goWorkFiles = packageManifests.filter(
		(packageManifest) => packageManifest.manifestKind === "goWork" && goWorkPaths.has(packageManifest.path),
	)

	// a toolchain of "default" names no version
	return [goModFile, ...goWorkFiles]
		.flatMap((packageManifest) =>
			!("goVersion" in packageManifest || "toolchain" in packageManifest)
				? []
				: [packageManifest.goVersion, packageManifest.toolchain],
		)
		.filter((goVersion): goVersion is string => !!goVersion && /\d/.test(goVersion))
		.sort(compareGoVersions)
		.at(-1)
}

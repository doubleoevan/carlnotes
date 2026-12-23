import { posix } from "node:path"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toEcosystemManifestName } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReader"
import { toGoModulePath } from "./goModules"
import { type InspectionDecision, verificationRejection } from "./inspectionDecisions"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"
import { satisfiesCargoRequirement } from "./packageVersions"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"

type VerifyPackageChangesOptions = {
	onRefusal?: (decision: InspectionDecision) => void
	orderedPackageChanges: InspectionPackageChange[]
	dependencies: PackageDependency[]
	// the files that a finding may cite and the lines on which the manifests declare each package
	snapshotFiles: Map<string, string>
	packageManifests: SourceReaderPackageManifest[]
}

/**
 * Links each action to its workspace checks and a stable Inspection Finding fingerprint.
 */
export function verifyPackageChanges({
	onRefusal,
	orderedPackageChanges,
	dependencies,
	snapshotFiles,
	packageManifests,
}: VerifyPackageChangesOptions): {
	inspectionFindings: VerifiedInspectionFinding[]
	fixGuidanceByPackageChangeActionId: Record<string, string>
} {
	// Group only dependencies that can supply the same installed release.
	const dependenciesByPackageVersion = Map.groupBy(dependencies, toPackageVersionKey)
	// The first action in impact order represents the issue. All actions retain their own verified fix.
	const inspectionFindingsByFingerprint = new Map<string, VerifiedInspectionFinding>()
	const fixGuidanceByPackageChangeActionId: Record<string, string> = {}
	for (const row of orderedPackageChanges) {
		const packageCallSite = row.packageCallSites[0]
		const isDeclarationChange = isPackageDeclarationChange(row)
		// find the dependency for the cited declaration or call site
		const dependency = dependenciesByPackageVersion
			.get(toPackageVersionKey(row))
			?.find((candidate) =>
				isDeclarationChange
					? row.declaringWorkspacePaths.includes(candidate.workspace)
					: packageCallSite && candidate.packageCallSites.includes(packageCallSite),
			)
		// skip missing dependencies
		if (!dependency) {
			onRefusal?.(packageRefusal(row))
			continue
		}
		// build the appropriate report
		const report = isDeclarationChange
			? toPackageDeclarationReport({ row, dependency, snapshotFiles, packageManifests })
			: toPackageChangeReport(row, dependency)
		// verify the resulting finding
		const verifyInspectionFindingResult = verifyInspectionFinding({ inspectionKind: "upgrades", report, snapshotFiles })
		if (verifyInspectionFindingResult.status !== "verified") {
			onRefusal?.(packageRefusal(row, dependency, report, verifyInspectionFindingResult.reason))
			continue
		}
		// two adoptions at the same symbol share status and history, even if the release text changes
		const inspectionFinding = verifyInspectionFindingResult.inspectionFinding
		const { fingerprint } = inspectionFinding
		if (!inspectionFindingsByFingerprint.has(fingerprint)) {
			inspectionFindingsByFingerprint.set(fingerprint, inspectionFinding)
		}
		// a declaration with no version to move to has one review per package in the manifest.
		// the declaration's stored fix is already specific to that review
		row.inspectionFindingFingerprint = fingerprint
		if (isDeclarationChange && !row.targetPackageVersion) {
			continue
		}
		// Keep the workspace checks in the encrypted inspection, outside the public package list.
		const packageChangeIdentity = [
			fingerprint,
			row.packageName,
			row.installedPackageVersion,
			row.targetPackageVersion ?? row.installedPackageVersion,
			row.packageChangeSummary,
			row.packageEvidenceUrl,
			row.packageCallSites,
		]
		row.packageChangeActionId = new Bun.CryptoHasher("sha256")
			.update(JSON.stringify(packageChangeIdentity))
			.digest("hex")
		fixGuidanceByPackageChangeActionId[row.packageChangeActionId] = inspectionFinding.fix
	}
	return { inspectionFindings: [...inspectionFindingsByFingerprint.values()], fixGuidanceByPackageChangeActionId }
}

// Keep the most specific location available when a package action loses its supporting evidence.
function packageRefusal(
	row: InspectionPackageChange,
	dependency?: PackageDependency,
	report?: unknown,
	reason?: string,
): InspectionDecision {
	const call = row.packageCallSites[0]
	const workspace = dependency?.workspace ?? row.declaringWorkspacePaths[0] ?? ""
	const filePath =
		dependency?.declarationPath ?? call?.filePath ?? posix.join(workspace, toEcosystemManifestName(row.ecosystem))
	const site = report ?? {
		filePath,
		focusLine: dependency?.declarationLine ?? call?.line,
		findingType: "packageChange",
	}
	// Distinguish a missing dependency from a declaration that cannot be pinned.
	const missing = dependency
		? "The pinned dependency declaration has no unique source location."
		: "No matching installed dependency for this package action."
	return verificationRejection(site, report && reason ? reason : missing)
}

// an installed release can be deprecated even if no application code imports the release. a linter is an example.
// a Go module, a Python distribution or a crate with no call is cited where its manifest declares it
function isPackageDeclarationChange(row: InspectionPackageChange): boolean {
	const hasCallSites = row.packageCallSites.length > 0
	if ((row.ecosystem === "go" || row.ecosystem === "pypi" || row.ecosystem === "cargo") && !hasCallSites) {
		return true
	}
	const isReplacementWithoutCalls = !!row.replacementPackageName && !hasCallSites
	return !row.targetPackageVersion && (row.packageChangeKinds.includes("Deprecations") || isReplacementWithoutCalls)
}

// a package can appear under overrides or resolutions too. the source reader leaves overrides and resolutions out.
// a package that two groups declare has no single line to cite
function findDependencyLine(
	packageManifests: SourceReaderPackageManifest[],
	filePath: string,
	declaredPackageName: string,
): number | undefined {
	const packageManifest = packageManifests.find(({ path }) => path === filePath)
	const manifestRequires = packageManifest && packageManifest.manifestKind !== "goWork" ? packageManifest.requires : []
	const dependencyDeclarations = manifestRequires.filter(({ packageName }) => packageName === declaredPackageName)
	return dependencyDeclarations.length === 1 ? dependencyDeclarations[0]?.line : undefined
}

// Cite the exact dependency key in the selected manifest, never a guessed line or a made-up call site.
function toPackageDeclarationReport({
	row,
	dependency,
	snapshotFiles,
	packageManifests,
}: Pick<VerifyPackageChangesOptions, "snapshotFiles" | "packageManifests"> & {
	row: InspectionPackageChange
	dependency: PackageDependency
}): Record<string, unknown> | null {
	const isGoModule = row.ecosystem === "go"
	const filePath =
		dependency.declarationPath ?? posix.join(dependency.workspace, toEcosystemManifestName(row.ecosystem))
	const manifestText = snapshotFiles.get(filePath)
	if (!manifestText) {
		return null
	}
	// The dependency reader already resolved this direct declaration. Skip ambiguous duplicate keys.
	const declaredPackageName = dependency.declaredPackageName ?? row.packageName
	const declarationPattern = new RegExp(`"${RegExp.escape(declaredPackageName)}"\\s*:`, "g")
	const declarationMatches = isGoModule ? [] : [...manifestText.matchAll(declarationPattern)]
	const declarationMatch = declarationMatches[0]
	// take the declaration line from the manifest text if the name appears once. otherwise take the source reader's line
	const line =
		dependency.declarationLine ??
		(declarationMatch && declarationMatches.length === 1
			? manifestText.slice(0, declarationMatch.index).split("\n").length
			: findDependencyLine(packageManifests, filePath, declaredPackageName))
	// skip an unresolved declaration
	if (!line) {
		return null
	}
	return {
		filePath,
		symbolName: declaredPackageName,
		startLine: line,
		endLine: line,
		focusLine: line,
		mechanism: row.packageChangeReason.slice(0, 300),
		fix: toDeclarationFix(row, dependency),
		findingType: row.replacementPackageName ? "replacePackage" : "reviewPackageChange",
		subject: "stackHealth",
		impact: "low",
		severity: "low",
		isOnHotPath: false,
		fixEffort: "medium",
	}
}

function pythonChecks(dependency: PackageDependency): string {
	const checks = dependency.workspaceCheckCommands.join(", ") || "the checks declared by the project"
	// Request a lock refresh only when the repository supplied one.
	const workflow =
		dependency.packageManager === "pip"
			? "Use the project’s pip requirements workflow."
			: dependency.hasPythonLock
				? `Refresh the existing lock with ${dependency.packageManager}.`
				: `Use the project’s ${dependency.packageManager} workflow.`
	return `${workflow} Run ${checks}.`
}

function toDeclarationFix(row: InspectionPackageChange, dependency: PackageDependency): string {
	if (row.ecosystem === "pypi") {
		return [row.packageChangeSummary, row.packageEvidenceUrl, pythonChecks(dependency)].join("\n")
	}
	// Keep the replacement and its release in the migration guidance.
	if (row.replacementPackageName) {
		const replacementVersion = row.replacementPackageVersion ? ` ${row.replacementPackageVersion}` : ""
		return `${row.packageChangeSummary}${replacementVersion}. Check the migration guide and verify the workspace checks.`
	}
	if (row.targetPackageVersion) {
		return `${row.packageChangeSummary} Plan the migration before you upgrade. ${checkGuidance(row, dependency)}`
	}

	// a deprecation names no version to move to
	const runtimeLabel = RUNTIME_LABELS[row.ecosystem ?? "npm"] ?? "runtime and peer dependencies"
	const tidyCommand = row.ecosystem === "go" ? `${GO_TIDY_COMMAND}, ` : ""
	const hasOwnChecks = row.ecosystem === "go" || row.ecosystem === "cargo"
	const workspaceChecks = hasOwnChecks ? ` Run ${tidyCommand}${toCheckCommands(dependency)}.` : ""
	return `Check the maintainer’s migration guide for ${row.packageName} ${row.installedPackageVersion}. Identify a supported version that fits the repository’s ${runtimeLabel}. Verify the configuration and checks before proposing a package upgrade. If none is compatible, explain the blocker and leave the dependency unchanged.${workspaceChecks}`
}

const GO_TIDY_COMMAND = "`go mod tidy`"

// what a supported version has to fit in an ecosystem whose packages name one runtime
const RUNTIME_LABELS: Partial<Record<NonNullable<InspectionPackageChange["ecosystem"]>, string>> = {
	go: "Go version",
	cargo: "Rust version",
}

// name the module path of the version. a new major version changes the module path and every import of the module
function toGoUpgradeSteps(row: InspectionPackageChange, dependency: PackageDependency): string {
	const modulePath = toGoModulePath(row.packageName, row.targetPackageVersion ?? "")
	const importStep = modulePath === row.packageName ? "" : `Change each import of ${row.packageName} to ${modulePath}. `
	const upgradeCommands = `\`go get ${modulePath}@${row.targetPackageVersion}\`, ${GO_TIDY_COMMAND}, ${toCheckCommands(dependency)}`
	return `${importStep}In ${toFolderLabel(dependency.workspace)}, run ${upgradeCommands}.`
}

// name a folder inside a sentence. a backtick in the folder's name would end the code span
function toFolderLabel(folder: string): string {
	return folder === "." ? "the repository root" : `\`${folder.replaceAll("`", "")}\``
}

// name the requirement lines and the command that moves the lock to the version. the lock can hold two versions of a
// crate, so the command names the installed version. only a path and a line are cited, never a line's text
function toCargoUpgradeSteps(row: InspectionPackageChange, dependency: PackageDependency): string {
	const targetCrateVersion = row.targetPackageVersion ?? ""
	const cargoDeclarations = dependency.cargoDeclarations ?? []
	const toRequirementLabel = (requirementDeclarations: typeof cargoDeclarations): string => {
		const lineLabels = requirementDeclarations.map(
			({ filePath, line }) => `\`${filePath.replaceAll("`", "")}:${line}\``,
		)
		return `${lineLabels.length > 1 ? "requirements" : "requirement"} at ${lineLabels.join(" and ")}`
	}

	// Cargo refuses a version that a requirement does not allow, so that requirement changes first
	const blockingDeclarations = cargoDeclarations.filter(
		({ requirement }) => !!requirement && !satisfiesCargoRequirement(targetCrateVersion, requirement),
	)
	const requirementStep = blockingDeclarations.length
		? `Change the ${toRequirementLabel(blockingDeclarations)} to allow ${targetCrateVersion} first.`
		: `The ${toRequirementLabel(cargoDeclarations)} ${cargoDeclarations.length > 1 ? "allow" : "allows"} ${targetCrateVersion}.`

	// a release can need a newer Rust than the project is known to build on
	const requiredRustVersion = dependency.readRequiredRustVersion?.(targetCrateVersion)
	const rustVersionNote =
		requiredRustVersion && !dependency.rustVersion
			? ` ${row.packageName} ${targetCrateVersion} needs Rust ${requiredRustVersion} or later, and this package names no Rust version.`
			: ""
	const updateCommand = `\`cargo update -p ${row.packageName}@${row.installedPackageVersion} --precise ${targetCrateVersion}\``
	return `${requirementStep} In ${toFolderLabel(dependency.workspace)}, run ${updateCommand}, ${toCheckCommands(dependency)}.${rustVersionNote}`
}

function toCheckCommands({ workspaceCheckCommands }: PackageDependency): string {
	return workspaceCheckCommands.map((checkCommand) => `\`${checkCommand}\``).join(" and ")
}

function checkGuidance(row: InspectionPackageChange, dependency: PackageDependency): string {
	if (row.ecosystem === "pypi") {
		return pythonChecks(dependency)
	}
	if (row.ecosystem === "go") {
		return toGoUpgradeSteps(row, dependency)
	}
	// a replacement crate has no version of this crate to move to
	if (row.ecosystem === "cargo") {
		return row.targetPackageVersion ? toCargoUpgradeSteps(row, dependency) : `Run ${toCheckCommands(dependency)}.`
	}
	// Keep workspace-specific instructions for npm changes.
	const workspaceCheckCommands = dependency.workspaceCheckCommands.join(", ") || "Confirm the repository checks in CI"
	return (row.replacedReviewFingerprints?.length ?? 0) > 1
		? "Refresh the lockfile and run the checks in each affected workspace."
		: `Refresh the lockfile with ${dependency.packageManager}. ${workspaceCheckCommands}.`
}
function toPackageChangeReport(
	row: InspectionPackageChange,
	dependency: PackageDependency,
): Record<string, unknown> | null {
	// require a cited package call
	const packageCallSite = row.packageCallSites[0]
	if (!packageCallSite) {
		return null
	}
	// choose a compatibility review, replacement or upgrade
	const isReplacement = row.packageChangeKinds.includes("Replacements")
	const needsReview = !isReplacement && !row.packageChangeKinds.includes("New features")
	const action = needsReview
		? `Check ${row.packageName} ${row.targetPackageVersion} for compatibility with the affected uses. Plan the necessary changes before upgrading.`
		: isReplacement
			? row.packageChangeSummary
			: `Move ${row.packageName} to ${row.targetPackageVersion}\n${row.packageChangeSummary}`
	// tailor verification to the workspace command
	const workspaceCheckGuidance = checkGuidance(row, dependency)
	// assemble the fix instructions
	const fix = [
		action,
		row.packageEvidenceUrl,
		workspaceCheckGuidance,
		row.packageCallSites.map((callSite) => `${callSite.filePath}:${callSite.line}`).join(", "),
	]
		.join("\n")
		.slice(0, 1000)
	return {
		...packageCallSite,
		startLine: packageCallSite.line,
		endLine: packageCallSite.line,
		focusLine: packageCallSite.line,
		mechanism: row.packageChangeReason.slice(0, 300),
		fix,
		findingType: needsReview ? "reviewPackageChange" : isReplacement ? "replacePackage" : "adoptPackageFeature",
		subject: "stackHealth",
		impact: "medium",
		severity: "medium",
		isOnHotPath: false,
		fixEffort: row.isPackageMigrationPlanRequired ? "large" : needsReview ? "medium" : "small",
	}
}

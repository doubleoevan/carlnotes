// combine the package changes of a repository, so the same change of several workspaces is one row with every call site
import {
	type InspectionPackageChange,
	selectInspectionPackageChanges,
} from "@carlnotes/contracts/inspectionPackageChanges"
import { appendItems } from "./appendItems"
import { isGeneratedCsharp } from "./generatedCsharp"
import { usageReason } from "./packageChangeText"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"

type GroupPackageChangesOptions = {
	packageChanges: InspectionPackageChange[]
	dependencies: PackageDependency[]
	// the texts of the selected files, which tell the code that a tool wrote
	snapshotFiles: ReadonlyMap<string, string>
}

/**
 * Combines the same change of several workspaces. A person acts on hand-written code first, so the uses in generated
 * files come last, and they ask for no migration plan.
 */
export function groupPackageChanges({
	packageChanges,
	dependencies,
	snapshotFiles,
}: GroupPackageChangesOptions): InspectionPackageChange[] {
	// one generated file can hold many uses, so check each file once
	const isGeneratedByPath = new Map<string, boolean>()
	const isGeneratedFile = (filePath: string): boolean =>
		isGeneratedByPath.getOrInsertComputed(filePath, () =>
			isGeneratedCsharp(filePath, snapshotFiles.get(filePath) ?? ""),
		)

	// combine matching changes across workspaces
	const groupedChanges = new Map<string, InspectionPackageChange>()
	const instructions = new Map(
		dependencies.map((dependency) => [
			JSON.stringify([dependency.ecosystem ?? "npm", dependency.packageName, dependency.workspace]),
			[dependency.packageManager, ...dependency.workspaceCheckCommands],
		]),
	)
	// every row lists all workspaces that declare the package, so a row without calls adds nothing to one with calls
	const calledChangeKeys = new Set(
		packageChanges.filter(({ packageCallSites }) => packageCallSites.length).map(toChangeKey),
	)
	for (const packageChange of packageChanges) {
		if (!packageChange.packageCallSites.length && calledChangeKeys.has(toChangeKey(packageChange))) {
			continue
		}

		// Different workspace comparisons need independent citations and Fix Prompts.
		const key = groupingKey(packageChange, instructions)
		const existingPackageChange = groupedChanges.get(key)
		if (existingPackageChange) {
			appendItems(existingPackageChange.packageCallSites, packageChange.packageCallSites)
		} else {
			// the changes of one workspace share the list of an API's calls
			groupedChanges.set(key, { ...packageChange, packageCallSites: [...packageChange.packageCallSites] })
		}
	}
	// Keep each release's declarations separate, including workspaces without calls.
	const declaringWorkspacesByPackageVersion = listDeclaringWorkspaces(dependencies)
	for (const packageChange of groupedChanges.values()) {
		Object.assign(packageChange, declaringWorkspacesByPackageVersion.get(toPackageVersionKey(packageChange)))
		// One call object can appear in several release clauses. Two calls on the same line stay distinct.
		const packageCallSites = [...new Set(packageChange.packageCallSites)]
		const handWrittenCallSites = packageCallSites.filter(({ filePath }) => !isGeneratedFile(filePath))
		const generatedCallSites = packageCallSites.filter(({ filePath }) => isGeneratedFile(filePath))
		packageChange.packageCallSites = [...handWrittenCallSites, ...generatedCallSites]
		// Name every use that a move to another version can change.
		if (
			packageChange.targetPackageVersion &&
			packageChange.targetPackageVersion !== packageChange.installedPackageVersion &&
			packageChange.packageCallSites.length
		) {
			packageChange.packageChangeReason = usageReason(
				packageChange.packageName,
				packageChange.targetPackageVersion,
				packageChange.packageCallSites,
			)
		}
		packageChange.isPackageMigrationPlanRequired ||= handWrittenCallSites.length >= 10
		packageChange.packageChangeImpactScore +=
			Math.min(4, packageChange.packageCallSites.length) + Math.min(3, packageChange.declaringWorkspacePaths.length)
	}
	return selectInspectionPackageChanges([...groupedChanges.values()])
}

// name a change without the workspace that it is for
function toChangeKey(packageChange: InspectionPackageChange): string {
	return JSON.stringify([
		packageChange.ecosystem ?? "npm",
		packageChange.packageName,
		packageChange.installedPackageVersion,
		packageChange.targetPackageVersion,
		packageChange.packageChangeSummary,
		packageChange.packageEvidenceUrl,
		// Distinguish replacements with different causes.
		packageChange.packageChangeKinds.includes("Replacements") ? packageChange.packageChangeReason : null,
	])
}

function groupingKey(packageChange: InspectionPackageChange, instructions: Map<string, string[]>): string {
	return JSON.stringify([
		toChangeKey(packageChange),
		// Keep workspace guidance with the calls it applies to.
		packageChange.packageCallSites.length
			? instructions.get(
					JSON.stringify([
						packageChange.ecosystem ?? "npm",
						packageChange.packageName,
						packageChange.declaringWorkspacePaths[0],
					]),
				)
			: null,
	])
}

type DeclaringWorkspaces = Pick<InspectionPackageChange, "declaringWorkspacePaths" | "isDeclaredPackageVersion">

// List the workspaces of each package version. The version is installed only if every one of them confirms it.
function listDeclaringWorkspaces(dependencies: PackageDependency[]): Map<string, DeclaringWorkspaces> {
	const declaringWorkspacesByPackageVersion = new Map<string, DeclaringWorkspaces>()
	for (const [packageVersionKey, packageDependencies] of Map.groupBy(dependencies, toPackageVersionKey)) {
		declaringWorkspacesByPackageVersion.set(packageVersionKey, {
			declaringWorkspacePaths: [...new Set(packageDependencies.map(({ workspace }) => workspace))].sort(),
			...(packageDependencies.some(({ isDeclaredPackageVersion }) => isDeclaredPackageVersion)
				? { isDeclaredPackageVersion: true }
				: {}),
		})
	}
	return declaringWorkspacesByPackageVersion
}

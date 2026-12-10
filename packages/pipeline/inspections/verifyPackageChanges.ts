import { parseExpression } from "@babel/parser"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionFinderOptions } from "./inspectionFinder"
import type { PackageDependency } from "./packageDependencies"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"

/** Links each action to its workspace checks and a stable Inspection Finding fingerprint. */
export function verifyPackageChanges(
	orderedPackageChanges: InspectionPackageChange[],
	dependencies: PackageDependency[],
	snapshotFiles: InspectionFinderOptions["snapshotFiles"],
): { findings: VerifiedInspectionFinding[]; fixGuidanceByPackageChangeActionId: Record<string, string> } {
	// Group only dependencies that can supply the same installed release.
	const dependenciesByPackageRelease = Map.groupBy(dependencies, packageReleaseKey)
	// The first action in impact order represents the issue. All actions retain their own verified fix.
	const findingsByFingerprint = new Map<string, VerifiedInspectionFinding>()
	const fixGuidanceByPackageChangeActionId: Record<string, string> = {}
	for (const row of orderedPackageChanges) {
		// An installed release can be deprecated even when no application code imports it (for example, a linter).
		const isDeclaration =
			!row.targetPackageVersion &&
			row.packageChangeKinds.includes("Deprecations") &&
			!row.packageChangeKinds.includes("Replacements")
		const packageCallSite = row.packageCallSites[0]
		const dependency = dependenciesByPackageRelease
			.get(packageReleaseKey(row))
			?.find((candidate) =>
				isDeclaration
					? row.declaringWorkspacePaths.includes(candidate.workspace)
					: packageCallSite && candidate.packageCallSites.includes(packageCallSite),
			)
		if (!dependency) {
			continue
		}
		const report = isDeclaration
			? toPackageDeclarationReport(row, dependency, snapshotFiles)
			: toPackageChangeReport(row, dependency)
		const verifyInspectionFindingResult = verifyInspectionFinding({ inspectionKind: "upgrades", report, snapshotFiles })
		if (verifyInspectionFindingResult.status !== "verified") {
			continue
		}
		// Two adoptions at the same symbol share status and history, even when the release text changes.
		const inspectionFinding = verifyInspectionFindingResult.finding
		const { fingerprint } = inspectionFinding
		if (!findingsByFingerprint.has(fingerprint)) {
			findingsByFingerprint.set(fingerprint, inspectionFinding)
		}
		// A declaration has one review per package in the manifest. Its stored fix is already specific to that review.
		row.inspectionFindingFingerprint = fingerprint
		if (isDeclaration) {
			continue
		}
		// Keep the workspace checks in the encrypted inspection, outside the public package list.
		const identity = [
			fingerprint,
			row.packageName,
			row.installedPackageVersion,
			row.targetPackageVersion ?? row.installedPackageVersion,
			row.packageChangeSummary,
			row.packageEvidenceUrl,
			row.packageCallSites,
		]
		row.packageChangeActionId = new Bun.CryptoHasher("sha256").update(JSON.stringify(identity)).digest("hex")
		fixGuidanceByPackageChangeActionId[row.packageChangeActionId] = inspectionFinding.fix
	}
	return { findings: [...findingsByFingerprint.values()], fixGuidanceByPackageChangeActionId }
}

// A package can also appear under overrides or resolutions. Only direct declarations count.
function declarationLine(text: string, name: string): number | undefined {
	try {
		const manifest = parseExpression(text)
		if (manifest.type !== "ObjectExpression") {
			return
		}
		const lines: number[] = []
		for (const group of manifest.properties) {
			if (
				group.type !== "ObjectProperty" ||
				group.key.type !== "StringLiteral" ||
				!["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].includes(group.key.value) ||
				group.value.type !== "ObjectExpression"
			) {
				continue
			}
			for (const entry of group.value.properties) {
				if (
					entry.type === "ObjectProperty" &&
					entry.key.type === "StringLiteral" &&
					entry.key.value === name &&
					entry.loc
				) {
					lines.push(entry.loc.start.line)
				}
			}
		}
		return lines.length === 1 ? lines[0] : undefined
	} catch {
		return
	}
}

// Cite the exact dependency key in the selected manifest, never a guessed line or a made-up call site.
function toPackageDeclarationReport(
	row: InspectionPackageChange,
	dependency: PackageDependency,
	files: Map<string, string>,
): Record<string, unknown> | null {
	const filePath = dependency.workspace === "." ? "package.json" : `${dependency.workspace}/package.json`
	const text = files.get(filePath)
	if (!text) {
		return null
	}
	// The dependency reader already resolved this direct declaration. Skip ambiguous duplicate keys.
	const pattern = new RegExp(`"${RegExp.escape(row.packageName)}"\\s*:`, "g")
	const matches = [...text.matchAll(pattern)]
	const match = matches[0]
	const line =
		match && matches.length === 1
			? text.slice(0, match.index).split("\n").length
			: declarationLine(text, row.packageName)
	if (!line) {
		return null
	}
	return {
		filePath,
		symbolName: row.packageName,
		startLine: line,
		endLine: line,
		focusLine: line,
		mechanism: row.packageChangeReason.slice(0, 300),
		fix: `Check the maintainer’s migration guide for ${row.packageName} ${row.installedPackageVersion}. Identify a supported version that fits the repository’s runtime and peer dependencies. Verify the configuration and checks before proposing a package upgrade. If none is compatible, explain the blocker and leave the dependency unchanged.`,
		findingType: "reviewPackageChange",
		subject: "stackHealth",
		impact: "low",
		severity: "low",
		isOnHotPath: false,
		fixEffort: "medium",
	}
}

function toPackageChangeReport(
	row: InspectionPackageChange,
	dependency: PackageDependency,
): Record<string, unknown> | null {
	const packageCallSite = row.packageCallSites[0]
	if (!packageCallSite) {
		return null
	}
	const isReplacement = row.packageChangeKinds.includes("Replacements")
	const needsReview = !isReplacement && !row.packageChangeKinds.includes("New features")
	const action = needsReview
		? `Check ${row.packageName} ${row.targetPackageVersion} for compatibility with the affected uses. Plan the necessary changes before upgrading.`
		: isReplacement
			? row.packageChangeSummary
			: `Move ${row.packageName} to ${row.targetPackageVersion}\n${row.packageChangeSummary}`
	const workspaceCheckCommands = dependency.workspaceCheckCommands.join(", ") || "Confirm the repository checks in CI"
	const fix = [
		action,
		row.packageEvidenceUrl,
		`Refresh the lockfile with ${dependency.packageManager}. ${workspaceCheckCommands}.`,
		row.packageCallSites.map((s) => `${s.filePath}:${s.line}`).join(", "),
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

function packageReleaseKey({
	packageName,
	installedPackageVersion,
}: Pick<PackageDependency, "packageName" | "installedPackageVersion">): string {
	return JSON.stringify([packageName, installedPackageVersion])
}

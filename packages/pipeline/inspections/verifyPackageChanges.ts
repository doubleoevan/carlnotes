import { parseExpression } from "@babel/parser"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { type PackageDependency, toPackageVersionKey } from "./packageDependencies"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"

/** Links each action to its workspace checks and a stable Inspection Finding fingerprint. */
export function verifyPackageChanges(
	orderedPackageChanges: InspectionPackageChange[],
	dependencies: PackageDependency[],
	snapshotFiles: InspectionFinderOptions["snapshotFiles"],
): { inspectionFindings: VerifiedInspectionFinding[]; fixGuidanceByPackageChangeActionId: Record<string, string> } {
	// Group only dependencies that can supply the same installed release.
	const dependenciesByPackageVersion = Map.groupBy(dependencies, toPackageVersionKey)
	// The first action in impact order represents the issue. All actions retain their own verified fix.
	const inspectionFindingsByFingerprint = new Map<string, VerifiedInspectionFinding>()
	const fixGuidanceByPackageChangeActionId: Record<string, string> = {}
	for (const row of orderedPackageChanges) {
		// An installed release can be deprecated even when no application code imports it (for example, a linter).
		const isManifestInspectionFinding =
			!row.targetPackageVersion &&
			(row.packageChangeKinds.includes("Deprecations") ||
				(!!row.replacementPackageName && !row.packageCallSites.length))
		// find the dependency for the cited declaration or call site
		const packageCallSite = row.packageCallSites[0]
		const dependency = dependenciesByPackageVersion
			.get(toPackageVersionKey(row))
			?.find((candidate) =>
				isManifestInspectionFinding
					? row.declaringWorkspacePaths.includes(candidate.workspace)
					: packageCallSite && candidate.packageCallSites.includes(packageCallSite),
			)
		// skip missing dependencies
		if (!dependency) {
			continue
		}
		// build the appropriate report
		const report = isManifestInspectionFinding
			? toPackageDeclarationReport(row, dependency, snapshotFiles)
			: toPackageChangeReport(row, dependency)
		// verify the resulting finding
		const verifyInspectionFindingResult = verifyInspectionFinding({ inspectionKind: "upgrades", report, snapshotFiles })
		if (verifyInspectionFindingResult.status !== "verified") {
			continue
		}
		// Two adoptions at the same symbol share status and history, even when the release text changes.
		const inspectionFinding = verifyInspectionFindingResult.inspectionFinding
		const { fingerprint } = inspectionFinding
		if (!inspectionFindingsByFingerprint.has(fingerprint)) {
			inspectionFindingsByFingerprint.set(fingerprint, inspectionFinding)
		}
		// A declaration has one review per package in the manifest. Its stored fix is already specific to that review.
		row.inspectionFindingFingerprint = fingerprint
		if (isManifestInspectionFinding) {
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

// A package can also appear under overrides or resolutions. Only direct declarations count.
function findDependencyLine(text: string, declaredPackageName: string): number | undefined {
	try {
		// parse the manifest as an object
		const manifest = parseExpression(text)
		if (manifest.type !== "ObjectExpression") {
			return
		}
		// collect matching dependency lines
		const lines: number[] = []
		for (const group of manifest.properties) {
			if (
				group.type !== "ObjectProperty" ||
				group.key.type !== "StringLiteral" ||
				!["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].includes(group.key.value) ||
				group.value.type !== "ObjectExpression"
			) {
				// skip unsupported manifest groups
				continue
			}
			for (const entry of group.value.properties) {
				// check the package key and source position
				if (
					entry.type === "ObjectProperty" &&
					entry.key.type === "StringLiteral" &&
					entry.key.value === declaredPackageName &&
					entry.loc
				) {
					// save its declaration line
					lines.push(entry.loc.start.line)
				}
			}
		}
		// require a unique location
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
	const declaredPackageName = dependency.declaredPackageName ?? row.packageName
	const declarationPattern = new RegExp(`"${RegExp.escape(declaredPackageName)}"\\s*:`, "g")
	const declarationMatches = [...text.matchAll(declarationPattern)]
	const declarationMatch = declarationMatches[0]
	// resolve the declaration line from text or syntax
	const line =
		declarationMatch && declarationMatches.length === 1
			? text.slice(0, declarationMatch.index).split("\n").length
			: findDependencyLine(text, declaredPackageName)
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
		fix: row.replacementPackageName
			? `${row.packageChangeSummary}${row.replacementPackageVersion ? ` ${row.replacementPackageVersion}` : ""}. Check the migration guide and verify the workspace checks.`
			: `Check the maintainer’s migration guide for ${row.packageName} ${row.installedPackageVersion}. Identify a supported version that fits the repository’s runtime and peer dependencies. Verify the configuration and checks before proposing a package upgrade. If none is compatible, explain the blocker and leave the dependency unchanged.`,
		findingType: row.replacementPackageName ? "replacePackage" : "reviewPackageChange",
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
	const workspaceCheckCommands = dependency.workspaceCheckCommands.join(", ") || "Confirm the repository checks in CI"
	const workspaceCheckGuidance =
		(row.replacedReviewFingerprints?.length ?? 0) > 1
			? "Refresh the lockfile and run the checks in each affected workspace."
			: `Refresh the lockfile with ${dependency.packageManager}. ${workspaceCheckCommands}.`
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

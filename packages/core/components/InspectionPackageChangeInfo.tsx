import { type InspectionPackageChangePage, toGitHubPermalink } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { PACKAGE_PAGE_URL_PREFIXES, toCurrentPackageVersionLabel } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionFindingInfoElements } from "./InspectionFindingInfo"

/**
 * Shows the versions and source evidence for one Tech Stack issue inside the issue's normal popup.
 */
export function InspectionPackageChangeInfo({
	packageChange,
	repository,
	commitSha,
	elements: { Text, Link },
}: {
	packageChange: InspectionPackageChange
	repository?: NonNullable<InspectionPackageChangePage["packageInspectionSnapshot"]>["repository"]
	commitSha?: string | null
	elements: InspectionFindingInfoElements
}) {
	// Keep the original package’s versions separate from a proposed replacement.
	const replacement =
		packageChange.replacementBuiltInApiName ??
		[packageChange.replacementPackageName, packageChange.replacementPackageVersion].filter(Boolean).join(" ")
	const versions = [
		toCurrentPackageVersionLabel(packageChange),
		packageChange.targetPackageVersion && `Recommended ${packageChange.targetPackageVersion}`,
		`Latest at inspection ${packageChange.latestStablePackageVersion}`,
		replacement && `Replacement ${replacement}`,
	].filter(Boolean)
	// a release with no notes cites its package page
	const hasReleaseNotes = !Object.values(PACKAGE_PAGE_URL_PREFIXES).some((packagePageUrlPrefix) =>
		packageChange.packageEvidenceUrl.startsWith(packagePageUrlPrefix),
	)
	return (
		<>
			<Text tone="muted" text={versions.join(" · ")} />
			{packageChange.declaringWorkspacePaths.some((path) => path !== ".") && (
				<Text
					tone="muted"
					text={packageChange.declaringWorkspacePaths
						.map((path) => (path === "." ? "Repository root" : path))
						.join(", ")}
				/>
			)}
			<Link
				href={packageChange.packageEvidenceUrl}
				label={
					hasReleaseNotes && packageChange.targetPackageVersion
						? `Release notes for ${packageChange.targetPackageVersion}`
						: "Evidence"
				}
			/>
			{/* Separate future changes from the calls already in use. */}
			{packageChange.migrationEntries?.map((entry) => (
				<MigrationEvidence
					key={entry.revision}
					entry={entry}
					repository={repository}
					commitSha={commitSha}
					elements={{ Text, Link }}
				/>
			))}
			{repository &&
				commitSha &&
				packageChange.packageCallSites.map(({ api, filePath, line }) => (
					<Link
						key={`${filePath}:${line}:${api}`}
						label={`${api} · ${filePath}:${line}`}
						href={toGitHubPermalink({ ...repository, commitSha, filePath, startLine: line, endLine: line })}
					/>
				))}
		</>
	)
}

function MigrationEvidence({
	entry,
	repository,
	commitSha,
	elements: { Text, Link },
}: {
	entry: NonNullable<InspectionPackageChange["migrationEntries"]>[number]
	repository?: NonNullable<InspectionPackageChangePage["packageInspectionSnapshot"]>["repository"]
	commitSha?: string | null
	elements: Pick<InspectionFindingInfoElements, "Text" | "Link">
}) {
	return (
		<>
			<Link href={entry.source} label={`${entry.skillName} · ${entry.api} · ${entry.range}`} />
			<Text tone="body" text={entry.why} />
			<Text tone="body" text={entry.fix} />
			{entry.sites.map(({ filePath, line }) => {
				const label = `${filePath}:${line}`
				return repository && commitSha ? (
					<Link
						key={label}
						label={label}
						href={toGitHubPermalink({ ...repository, commitSha, filePath, startLine: line, endLine: line })}
					/>
				) : (
					<Text key={label} tone="muted" text={label} />
				)
			})}
			{!entry.complete && <Text tone="muted" text="Review incomplete" />}
			{entry.complete && !entry.sites.length && <Text tone="muted" text="No affected site found" />}
		</>
	)
}

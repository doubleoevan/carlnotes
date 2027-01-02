import type { InspectionFinding } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionRepositoryLineData } from "@carlnotes/contracts/inspectionRepositories"
import { ROOT_MODULE_PATH } from "@carlnotes/contracts/inspections"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import type { TopicDetails, TopicResponse } from "@carlnotes/contracts/topics"

/**
 * Returns an inspection Topic's repository line if its read holds one. A feed's Topic holds none.
 */
export function toInspectionRepositoryLine(topic: TopicDetails | TopicResponse): InspectionRepositoryLineData | null {
	return "inspectionRepository" in topic ? (topic.inspectionRepository ?? null) : null
}

/**
 * The Clipboard card's copy: its title, which takes the place of the Topic roast and Artisanal Blend cards on an
 * inspection Topic's page, and the line of an Inspection Repository whose Inspections read the whole repository.
 */
export const INSPECTION_CLIPBOARD_COPY = { title: "Clipboard", wholeRepositoryLine: "Whole repository" } as const

/**
 * Returns the Clipboard card's workspaces section: its label with the picked workspaces out of the repository's, as
 * "Workspaces · 2 of 5", and their paths, or none if each Inspection reads the whole repository, which picks every
 * workspace. A repository line with no workspace count yet leaves the total out, and one from an api older than the
 * module paths, or no repository line, has no section.
 */
export function toClipboardWorkspaces(
	inspectionRepository: Pick<InspectionRepositoryLineData, "modulePaths" | "moduleCount"> | null | undefined,
): { label: string; paths: string[] } | null {
	if (inspectionRepository?.modulePaths === undefined) {
		return null
	}
	// Treat an empty workspace selection as the whole repository.
	const paths = inspectionRepository.modulePaths ?? []
	const { moduleCount } = inspectionRepository
	if (moduleCount === null || moduleCount === undefined) {
		return { label: paths.length > 0 ? `Workspaces · ${paths.length}` : "Workspaces", paths }
	}
	return { label: `Workspaces · ${paths.length > 0 ? paths.length : moduleCount} of ${moduleCount}`, paths }
}

/**
 * Returns an inspection Topic's repository line with the workspaces that a podcast episode's Inspection read, so the
 * podcast episode's page counts its own workspaces. An api older than the field keeps the Topic's.
 */
export function toPodcastEpisodeRepositoryLine(
	inspectionRepository: InspectionRepositoryLineData,
	podcastEpisode: Pick<PodcastEpisode, "inspectionModulePaths">,
): InspectionRepositoryLineData {
	const { inspectionModulePaths } = podcastEpisode
	return inspectionModulePaths === undefined
		? inspectionRepository
		: { ...inspectionRepository, modulePaths: inspectionModulePaths }
}

export type RepositoryCommit = { label: string; url: string; subject: string | null }

// Each explanation describes a decision already made by the server.
const READ_REASON: Record<string, string> = {
	owner: "The owner asked Carl to read the full selection again.",
	selection: "The selected workspaces changed.",
	rules: "The rules for this inspection changed.",
	baseline: "Carl couldn’t verify the last inspection against this commit.",
	model: "The inspection model changed.",
	age: "The last full read was at least 90 days ago.",
	change: "More than 30% of the selection changed.",
	coverage: "Following this change requires a wider read.",
}

/**
 * Returns the first applicable explanation for a read.
 */
export function inspectionReadReason(reasons?: string[] | null): string | undefined {
	if (reasons?.includes("model")) {
		return READ_REASON.model
	}
	return reasons?.map((key) => (Object.hasOwn(READ_REASON, key) ? READ_REASON[key] : undefined)).find(Boolean)
}
/**
 * Describes the read mode, starting commit and reason when available.
 */
export function toInspectionReadLabel(read: {
	readMode?: "full" | "incremental"
	readReasons?: string[] | null
	baseCommitSha?: string | null
}): string {
	// Show an incomplete read before its requested mode.
	if (read.readReasons?.includes("incomplete")) {
		return "Partial read"
	}
	// Name the starting commit only for incremental reads.
	const mode =
		read.readMode === "incremental"
			? read.baseCommitSha
				? `Incremental read from ${read.baseCommitSha.slice(0, 7)}`
				: "Incremental read"
			: "Full read"
	// Show the read mode and its first applicable reason.
	const reason = inspectionReadReason(read.readReasons)
	return reason ? `${mode} · ${reason}` : mode
}

/**
 * Returns the repository line's parts: the repository's name, its GitHub url, the url of its files at the commit of its
 * last Inspection, or at the default branch before the first Inspection pins one, and that commit at 7 characters with
 * its url and subject, null before the first Inspection pins it.
 */
export function toRepositoryLineParts({
	githubOwner,
	githubName,
	commitSha,
	commitSubject,
}: Pick<InspectionRepositoryLineData, "githubOwner" | "githubName" | "commitSha" | "commitSubject">): {
	repositoryName: string
	repositoryUrl: string
	treeUrl: string
	commit: RepositoryCommit | null
} {
	const repositoryUrl = `https://github.com/${githubOwner}/${githubName}`
	const treeUrl = `${repositoryUrl}/tree/${commitSha ?? "HEAD"}`
	const commit = commitSha
		? { label: commitSha.slice(0, 7), url: `${repositoryUrl}/commit/${commitSha}`, subject: commitSubject ?? null }
		: null
	return { repositoryName: `${githubOwner}/${githubName}`, repositoryUrl, treeUrl, commit }
}

/**
 * Returns a workspace's url on GitHub under the repository's files at a commit: the files themselves for the root files,
 * and the workspace's folder for any other.
 */
export function toWorkspaceUrl(treeUrl: string, modulePath: string): string {
	return modulePath === ROOT_MODULE_PATH
		? treeUrl
		: `${treeUrl}/${modulePath.split("/").map(encodeURIComponent).join("/")}`
}

const GITHUB_PERMALINK_PATTERN = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\//

/**
 * Returns the repository identifiers used to link findings to a pinned commit.
 */
export function toPermalinkRepository(permalink: string): { githubOwner: string; githubName: string } | null {
	const [, githubOwner, githubName] = GITHUB_PERMALINK_PATTERN.exec(permalink) ?? []
	return githubOwner && githubName ? { githubOwner, githubName } : null
}

/**
 * Returns the commit where a finding was last seen at 7 characters, linked to that commit on GitHub with its subject, or
 * null for a permalink outside GitHub.
 */
export function toInspectionFindingCommit({
	permalink,
	lastSeenCommitSha,
	lastSeenCommitSubject,
}: Pick<InspectionFinding, "permalink" | "lastSeenCommitSha" | "lastSeenCommitSubject">): RepositoryCommit | null {
	const repository = toPermalinkRepository(permalink)
	const commit = { commitSha: lastSeenCommitSha, commitSubject: lastSeenCommitSubject }
	return repository ? toRepositoryLineParts({ ...repository, ...commit }).commit : null
}

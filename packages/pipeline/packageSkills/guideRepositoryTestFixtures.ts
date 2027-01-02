// what the tests of the Skill jobs build alike: a stubbed GitHub repository, a package's versions on npm, and a draft
// that the writer returns
import type { SkillEntry, SkillEvidence } from "@carlnotes/contracts/packageSkills"
import type { RepositoryReader, RepositoryRelease } from "../inspections/repositoryReader"
import { readSkillProposals, type SkillProposal } from "./proposeSkillEntries"
import type { SkillPackageMetadata } from "./skillPackageReleases"

// the commit that every file of the repository is read at
export const GUIDE_COMMIT_SHA = "a".repeat(40)

// a repository with its releases, newest first, and the text of each file by its path
export type GuideRepository = {
	githubOwner: string
	githubName: string
	repositoryReleases?: { tagName: string; body: string }[]
	fileTextByPath?: Record<string, string>
	visibility?: string
}

/**
 * Creates a reader of one repository. A file at the tag of a release is the same as the repository's own file.
 */
export function createStubRepositoryReader({
	githubOwner,
	githubName,
	repositoryReleases = [],
	fileTextByPath = {},
	visibility = "public",
}: GuideRepository): RepositoryReader {
	const publishedReleases: RepositoryRelease[] = repositoryReleases.map((repositoryRelease) => ({
		...repositoryRelease,
		name: null,
		publishedAt: "2026-12-01T00:00:00Z",
	}))
	const repositoryReader: Partial<RepositoryReader> = {
		readRepository: async () => ({
			githubOwner,
			githubName,
			visibility,
			githubRepositoryId: 1,
			defaultBranch: "main",
			isArchived: false,
			homepage: null,
			description: null,
		}),
		// read the files at one commit
		readDefaultBranchCommit: async () => GUIDE_COMMIT_SHA,
		listTree: async () =>
			Object.entries(fileTextByPath).map(([filePath, fileText]) => ({ path: filePath, size: fileText.length })),
		readFiles: async (_githubRepository, _commitSha, filePaths) =>
			new Map(Object.entries(fileTextByPath).filter(([filePath]) => filePaths.includes(filePath))),
		readFileAtTag: async (_githubRepository, requestedTagName, filePath) =>
			repositoryReleases.some(({ tagName }) => tagName === requestedTagName) ? fileTextByPath[filePath] : undefined,
		// send the releases in pages, as GitHub does
		readReleases: async (_githubRepository, releaseLimit, pageNumber = 1) =>
			publishedReleases.slice((pageNumber - 1) * releaseLimit, pageNumber * releaseLimit),
	}
	return repositoryReader as RepositoryReader
}

/**
 * Returns the versions of a package as npm records them. Only a version with an integrity counts as published.
 */
export function toNpmVersions(packageName: string, versions: string[]): SkillPackageMetadata["versions"] {
	const dist = { integrity: "sha512-test" }
	return Object.fromEntries(versions.map((version) => [version, { name: packageName, version, dist }]))
}

/**
 * Returns what a draft becomes if the writer returns it alone for a section.
 */
export async function readDraftProposal(draft: object, guideSection: SkillEvidence): Promise<SkillProposal> {
	const writerResponse = JSON.stringify({ changes: ["An empty text is rejected"], entries: [draft] })
	const [proposal] = await readSkillProposals(writerResponse, guideSection)
	if (!proposal) {
		throw new Error("The writer's response has no proposal")
	}
	return proposal
}

/**
 * Returns the entry of a draft. A refused draft fails the test with its reason.
 */
export async function readDraftEntry(draft: object, guideSection: SkillEvidence): Promise<SkillEntry> {
	const { entry, reason } = await readDraftProposal(draft, guideSection)
	if (!entry) {
		throw new Error(reason)
	}
	return entry
}

// list what a GitHub repository says about one version: the texts of its releases, then the sections of its changelogs
import { DAY_MS } from "@carlnotes/contracts/time"
import { z } from "zod"
import { parseGitHubRepositoryUrl } from "../inspections/githubRepositoryUrl"
import { toLastNamePart } from "../inspections/packageTagNames"
import { type MajorRelease, toMajorVersionPart } from "./findMajorRelease"
import { queryGitHub } from "./githubGraphql"
import { findVersionSection } from "./versionSection"

// a release that is older than the version by more than this belongs to another package of the repository
const MAX_RELEASE_LEAD_MS = 7 * DAY_MS

// the names of files that explain a version, such as CHANGELOG.md, UPGRADE-8.0.md and release_notes.rst
const CHANGELOG_NAME_PATTERN =
	/^(?:change[-_]?log|changes|history|releases?|release[-_]notes|news|upgrad(?:e|ing)|migrat(?:ion|ing))(?:[-_.].*)?$/i
const MAX_CHANGELOG_FILES = 8

// the folders that hold the changelog of a whole repository: its root and its docs
const SHARED_FOLDER_PATHS = ["", "docs"]

/** What the maker of a package says about a version, and the address of the page. */
export type ReleaseNotes = { url: string; releaseNotesText: string }

/** The package whose notes are read, and its version. */
type ReleaseNotesPackage = Pick<MajorRelease, "packageName" | "packageVersion" | "repositoryDirectory">

// a repository's releases and folders, each in a field named after its position
const repositoryReleaseFields = z.record(
	z.string(),
	z.object({ url: z.string(), publishedAt: z.string().nullable(), description: z.string().nullable() }).nullable(),
)
const repositoryFolderFields = z.record(
	z.string(),
	z.object({ entries: z.array(z.object({ name: z.string(), type: z.string() })).nullish() }).nullable(),
)
const releasesAndFoldersResponse = z.object({
	repository: z.object({ nameWithOwner: z.string() }).nullable(),
	releases: repositoryReleaseFields.nullable(),
	folders: repositoryFolderFields.nullable(),
})
const changelogFilesResponse = z.object({
	files: z.record(z.string(), z.object({ text: z.string().nullish() }).nullable()).nullable(),
})

/**
 * Lists the notes of a release, the best place first. The changelogs are read only if the caller asks for more than the
 * releases have. Throws an error if GitHub doesn't respond.
 */
export async function* listRepositoryReleaseNotes(
	majorRelease: MajorRelease & { repositoryUrl: string },
	signal?: AbortSignal,
): AsyncGenerator<ReleaseNotes> {
	// read the releases of the version's possible tags and the folders that can hold a changelog
	const { packageVersion, publishedAt, repositoryUrl } = majorRelease
	const { githubOwner: repositoryOwner, githubName: repositoryName } = parseGitHubRepositoryUrl(repositoryUrl)
	const folderPaths = [...listPackageFolderPaths(majorRelease), ...SHARED_FOLDER_PATHS]
	const {
		repository: currentRepository,
		releases: repositoryReleases,
		folders: repositoryFolders,
	} = await queryGitHub({
		query: toReleasesAndFoldersQuery({
			tagNames: [...listPackageTags(majorRelease), ...listSharedTags(packageVersion)],
			folderPaths,
		}),
		variables: { owner: repositoryOwner, name: repositoryName },
		dataSchema: releasesAndFoldersResponse,
		signal,
	})

	// the releases are in the order of their tags
	const earliestReleaseMs = publishedAt.getTime() - MAX_RELEASE_LEAD_MS
	for (const repositoryRelease of Object.values(repositoryReleases ?? {})) {
		if (repositoryRelease?.description && Date.parse(repositoryRelease.publishedAt ?? "") >= earliestReleaseMs) {
			yield { url: repositoryRelease.url, releaseNotesText: repositoryRelease.description }
		}
	}

	// use the repository's current name. the registry can have an earlier name
	const changelogPaths = listChangelogPaths({ folderPaths, repositoryFolders: repositoryFolders ?? {}, packageVersion })
	if (currentRepository && changelogPaths.length > 0) {
		yield* listChangelogSections({
			nameWithOwner: currentRepository.nameWithOwner,
			changelogPaths,
			majorRelease,
			signal,
		})
	}
}

/**
 * Checks whether the address of notes names the package, in the tag of a release or in the folder of a changelog. The
 * packages of a repository can share every other address.
 */
export function isPackageInReleaseNotesUrl(releaseNotesUrl: string, releaseNotesPackage: ReleaseNotesPackage): boolean {
	const [, encodedTagName] = releaseNotesUrl.split("/releases/tag/")
	if (encodedTagName) {
		const tagName = encodedTagName.replaceAll("%40", "@").replaceAll("%2F", "/")
		return listPackageTags(releaseNotesPackage).includes(tagName)
	}

	// a changelog in the package's own folder
	const [, encodedPath = ""] = releaseNotesUrl.split("/blob/HEAD/")
	return listPackageFolderPaths(releaseNotesPackage).some((folderPath) =>
		encodedPath.startsWith(`${encodeURI(folderPath)}/`),
	)
}

// the ways to write the package's name in the tag of its version
// these tags come first, because the packages of a repository can have the same version
function listPackageTags({ packageName, packageVersion }: ReleaseNotesPackage): string[] {
	const plainVersion = packageVersion.replace(/^v/, "")
	const lastNamePart = toLastNamePart(packageName)
	return [
		`${packageName}@${plainVersion}`,
		`${lastNamePart}@${plainVersion}`,
		`${packageName}-v${plainVersion}`,
		`${lastNamePart}-v${plainVersion}`,
		`${lastNamePart}_v${plainVersion}`,
		`${lastNamePart}-${plainVersion}`,
		`${lastNamePart}/v${plainVersion}`,
		`${lastNamePart}/${plainVersion}`,
	]
}

function listSharedTags(packageVersion: string): string[] {
	const plainVersion = packageVersion.replace(/^v/, "")
	return [`release-${plainVersion}`, `rel/${plainVersion}`, `v${plainVersion}`, plainVersion]
}

// the folders that can have a changelog about only this package
function listPackageFolderPaths({ packageName, repositoryDirectory }: ReleaseNotesPackage): string[] {
	const lastNamePart = toLastNamePart(packageName)
	const usualFolderPaths = [lastNamePart, `packages/${lastNamePart}`, `crates/${lastNamePart}`]
	return [...new Set([...(repositoryDirectory ? [repositoryDirectory] : []), ...usualFolderPaths])]
}

function toReleasesAndFoldersQuery({ tagNames, folderPaths }: { tagNames: string[]; folderPaths: string[] }): string {
	const releaseQueries = tagNames.map(
		(tagName, tagIndex) =>
			`release${tagIndex}: release(tagName: ${toQueryText(tagName)}) { url publishedAt description }`,
	)
	const folderQueries = folderPaths.map(
		(folderPath, folderIndex) =>
			`folder${folderIndex}: ${toPathQuery(folderPath)} { ... on Tree { entries { name type } } }`,
	)
	return `query ($owner: String!, $name: String!) {
		repository(owner: $owner, name: $name) { nameWithOwner }
		releases: repository(owner: $owner, name: $name) { ${releaseQueries.join(" ")} }
		folders: repository(owner: $owner, name: $name) { ${folderQueries.join(" ")} }
	}`
}

// a file or a folder of the default branch
function toPathQuery(repositoryPath: string): string {
	return `object(expression: ${toQueryText(`HEAD:${repositoryPath}`)})`
}

// GraphQL needs the same quotes and escapes around a text as JSON
function toQueryText(plainText: string): string {
	return JSON.stringify(plainText)
}

type ListChangelogPathsOptions = {
	folderPaths: string[]
	repositoryFolders: z.infer<typeof repositoryFolderFields>
	packageVersion: string
}

function listChangelogPaths({ folderPaths, repositoryFolders, packageVersion }: ListChangelogPathsOptions): string[] {
	// some repositories have one file for each major version
	const majorVersionPattern = new RegExp(
		`(?<![\\d.])${RegExp.escape(toMajorVersionPart(packageVersion) ?? packageVersion)}(?!\\d)`,
	)
	const changelogPaths = folderPaths.flatMap((folderPath, folderIndex) => {
		// leave out folders and files with another name
		const changelogFileNames = (repositoryFolders[`folder${folderIndex}`]?.entries ?? [])
			.filter(({ name, type }) => type === "blob" && CHANGELOG_NAME_PATTERN.test(name))
			.map(({ name }) => name)

		// put the files that name this major version first
		return changelogFileNames
			.toSorted(
				(firstFileName, secondFileName) =>
					Number(majorVersionPattern.test(secondFileName)) - Number(majorVersionPattern.test(firstFileName)),
			)
			.map((changelogFileName) => (folderPath ? `${folderPath}/${changelogFileName}` : changelogFileName))
	})
	return changelogPaths.slice(0, MAX_CHANGELOG_FILES)
}

type ListChangelogSectionsOptions = {
	nameWithOwner: string
	changelogPaths: string[]
	majorRelease: MajorRelease
	signal?: AbortSignal
}

// the section about the version in each file with such a section
async function* listChangelogSections({
	nameWithOwner,
	changelogPaths,
	majorRelease: { packageName, packageVersion },
	signal,
}: ListChangelogSectionsOptions): AsyncGenerator<ReleaseNotes> {
	// read all files with one query
	const [repositoryOwner, repositoryName] = nameWithOwner.split("/")
	const fileQueries = changelogPaths.map(
		(changelogPath, changelogIndex) => `file${changelogIndex}: ${toPathQuery(changelogPath)} { ... on Blob { text } }`,
	)
	const { files: changelogFiles } = await queryGitHub({
		query: `query ($owner: String!, $name: String!) {
			files: repository(owner: $owner, name: $name) { ${fileQueries.join(" ")} }
		}`,
		variables: { owner: repositoryOwner, name: repositoryName },
		dataSchema: changelogFilesResponse,
		signal,
	})

	// a file can have no section about the version
	for (const [changelogIndex, changelogPath] of changelogPaths.entries()) {
		const changelogText = changelogFiles?.[`file${changelogIndex}`]?.text ?? ""
		const sectionText = findVersionSection(changelogText, {
			packageVersion,
			allowedHeadingNames: [packageName, nameWithOwner],
		})
		if (sectionText) {
			yield {
				url: `https://github.com/${nameWithOwner}/blob/HEAD/${encodeURI(changelogPath)}`,
				releaseNotesText: sectionText,
			}
		}
	}
}

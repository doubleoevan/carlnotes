// the repository reader over a fixture folder, for the evaluation and the tests. it sends no request: the repository's
// files are under tree/, its releases' bodies under releases/, and its context pages in the files its manifest lists.
// the manifest holds the sha256 of the tree as the commit SHA, and a folder whose tree no longer matches is refused
import { join, normalize, relative } from "node:path"
import { z } from "zod"
import { parseGitHubRepositoryUrl } from "./githubRepositoryReader"
import type { ContextPage } from "./readInspectionContext"
import {
	type RepositoryMetadata,
	type RepositoryName,
	RepositoryReadError,
	type RepositoryReader,
	type RepositoryTreeEntry,
} from "./repositoryReader"

// the fixture reader: the repository reads, and the context pages that the manifest lists by url
export type FixtureRepositoryReader = RepositoryReader & { readContextPages(urls: string[]): Promise<ContextPage[]> }

// a fixture's manifest.json: the repository as GitHub would describe it, the tree's hash as its commit SHA, its
// releases newest first, and the files that serve its context pages
const fixtureManifest = z.object({
	githubRepositoryId: z.number().int(),
	githubOwner: z.string(),
	githubName: z.string(),
	defaultBranch: z.string(),
	homepage: z.string().nullable(),
	description: z.string().nullable(),
	commitSha: z.string(),
	releases: z.array(z.object({ tagName: z.string(), name: z.string().nullable(), publishedAt: z.string().nullable() })),
	contextPages: z.array(z.object({ url: z.string(), path: z.string() })),
})

/**
 * Returns a reader over the fixture folder, once its tree has been checked against its manifest. Rejects with a
 * RepositoryReadError if the tree hashes to another SHA than the manifest holds.
 */
export async function createFixtureRepositoryReader(folderPath: string): Promise<FixtureRepositoryReader> {
	// read the manifest, and refuse a tree that changed since it was written
	const manifest = fixtureManifest.parse(await Bun.file(join(folderPath, "manifest.json")).json())
	const treeFolderPath = join(folderPath, "tree")
	const treeHash = await toFixtureTreeHash(treeFolderPath)
	if (treeHash !== manifest.commitSha) {
		throw new RepositoryReadError(
			"failed",
			`the fixture tree at ${folderPath} hashes to ${treeHash}, not to its manifest's ${manifest.commitSha}`,
		)
	}

	// the repository's metadata, and its tree listing with each file's path and size
	const metadata: RepositoryMetadata = { ...manifest, visibility: "public", isArchived: false }
	const treeEntries = await listFixtureTree(treeFolderPath)
	const treePaths = new Set(treeEntries.map((treeEntry) => treeEntry.path))

	// the fixture's one repository and one commit. any other reads as not found
	const requireRepository = ({ githubOwner, githubName }: RepositoryName): void => {
		const isFixture =
			githubOwner.toLowerCase() === manifest.githubOwner.toLowerCase() &&
			githubName.toLowerCase() === manifest.githubName.toLowerCase()
		if (!isFixture) {
			throw new RepositoryReadError("notFound", `no fixture repository ${githubOwner}/${githubName}`)
		}
	}

	// the fixture's repository at its commit
	const requireCommit = (repository: RepositoryName, commitSha: string): void => {
		requireRepository(repository)
		if (commitSha !== manifest.commitSha) {
			throw new RepositoryReadError("notFound", `no fixture commit ${commitSha}`)
		}
	}

	// every read comes from the folder
	return {
		// the repository by its url
		readRepository: async (url) => {
			requireRepository(parseGitHubRepositoryUrl(url))
			return metadata
		},
		// the repository by GitHub's id
		readRepositoryById: async (githubRepositoryId) => {
			if (githubRepositoryId !== manifest.githubRepositoryId) {
				throw new RepositoryReadError("notFound", `no fixture repository ${githubRepositoryId}`)
			}
			return metadata
		},
		// the one commit, and the tree at it
		readDefaultBranchCommit: async (repository) => {
			requireRepository(repository)
			return manifest.commitSha
		},
		// the fixture keeps no commit message
		readCommitSubject: async (repository, commitSha) => {
			requireCommit(repository, commitSha)
			return null
		},
		listTree: async (repository, commitSha) => {
			requireCommit(repository, commitSha)
			return treeEntries
		},
		readFiles: async (repository, commitSha, paths) => {
			// read each path the tree holds, and leave out a missing one
			requireCommit(repository, commitSha)
			const treePathsToRead = paths.filter((path) => treePaths.has(path))
			const texts = await Promise.all(treePathsToRead.map((path) => Bun.file(join(treeFolderPath, path)).text()))
			return new Map(treePathsToRead.map((path, i) => [path, texts[i] ?? ""]))
		},
		readArchive: async (repository, commitSha) => {
			// the tree under one top folder named for the repository and the commit, as GitHub's tarball has it
			requireCommit(repository, commitSha)
			const topFolder = `${manifest.githubOwner}-${manifest.githubName}-${commitSha.slice(0, 7)}`
			const archiveFiles = Object.fromEntries(
				await Promise.all(
					treeEntries.map(async (treeEntry) => [
						`${topFolder}/${treeEntry.path}`,
						await Bun.file(join(treeFolderPath, treeEntry.path)).bytes(),
					]),
				),
			)
			return (await new Bun.Archive(archiveFiles, { compress: "gzip" }).blob()).stream()
		},
		readReleases: async (repository, limit) => {
			// the newest releases, each with its body read from releases/
			requireRepository(repository)
			const releases = manifest.releases.slice(0, limit)
			const bodies = await Promise.all(
				releases.map((release) => Bun.file(join(folderPath, "releases", `${release.tagName}.md`)).text()),
			)
			return releases.map((release, i) => ({ ...release, body: bodies[i] ?? "" }))
		},
		readContextPages: async (urls) => {
			// serve each asked url that the manifest lists, in the order asked, from a file inside the fixture
			const contextPages = urls.flatMap((url) => manifest.contextPages.filter((contextPage) => contextPage.url === url))
			const texts = await Promise.all(
				contextPages.map((contextPage) => Bun.file(toFolderFilePath(folderPath, contextPage.path)).text()),
			)
			return contextPages.map((contextPage, i) => ({ url: contextPage.url, text: texts[i] ?? "" }))
		},
	}
}

/**
 * Returns the sha256 of a fixture tree: of each file's path and the sha256 of its bytes, one line each, sorted by path.
 * A fixture's manifest holds it as the commit SHA.
 */
export async function toFixtureTreeHash(treeFolderPath: string): Promise<string> {
	// hash each file's bytes
	const treeEntries = await listFixtureTree(treeFolderPath)
	const fileHashes = await Promise.all(
		treeEntries.map(async (treeEntry) =>
			new Bun.CryptoHasher("sha256").update(await Bun.file(join(treeFolderPath, treeEntry.path)).bytes()).digest("hex"),
		),
	)

	// hash the sorted lines of path and file hash
	const treeLines = treeEntries.map((treeEntry, i) => `${treeEntry.path}\0${fileHashes[i]}\n`)
	return new Bun.CryptoHasher("sha256").update(treeLines.join("")).digest("hex")
}

// every file under a fixture's tree folder, dot files included, sorted by path, with its size in bytes
async function listFixtureTree(treeFolderPath: string): Promise<RepositoryTreeEntry[]> {
	const paths = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: treeFolderPath, dot: true, onlyFiles: true }))
	return paths.toSorted().map((path) => ({ path, size: Bun.file(join(treeFolderPath, path)).size }))
}

// a path the manifest names, refused if it climbs out of the fixture folder
function toFolderFilePath(folderPath: string, path: string): string {
	const filePath = normalize(join(folderPath, path))
	if (relative(folderPath, filePath).startsWith("..")) {
		throw new RepositoryReadError("failed", `the fixture manifest names a path outside the fixture: ${path}`)
	}
	return filePath
}

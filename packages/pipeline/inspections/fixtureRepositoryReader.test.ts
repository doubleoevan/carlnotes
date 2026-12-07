// fixture repository reader tests: every read comes from the folder with no request, and a tree that changed after its
// manifest is refused
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createFixtureRepositoryReader, toFixtureTreeHash } from "./fixtureRepositoryReader"
import { RepositoryReadError } from "./repositoryReader"

// the fixture repository's name, and the url that names it
const REPOSITORY = { githubOwner: "carlnotes-fixtures", githubName: "orders-api" }
const REPOSITORY_URL = "https://github.com/carlnotes-fixtures/orders-api"

// the fixture's files, by path under tree/
const TREE_FILES = {
	"package.json": '{ "name": "orders-api", "scripts": { "postinstall": "node install.js" } }',
	"src/orders.ts": "export function listOrders() {}\n",
	".github/workflows/ci.yml": "name: ci\n",
}

// a fixture folder of its own for each test, and a fetch that fails the test if anything is requested
let folderPath = ""
beforeEach(async () => {
	folderPath = mkdtempSync(join(tmpdir(), "fixture-repository-"))
	spyOn(globalThis, "fetch").mockImplementation((() => {
		throw new Error("the fixture reader sent a request")
	}) as unknown as typeof fetch)

	// the tree, a release body, and a context page
	for (const [path, text] of Object.entries(TREE_FILES)) {
		await Bun.write(join(folderPath, "tree", path), text)
	}
	await Bun.write(join(folderPath, "releases", "v1.2.0.md"), "Paged the order export.")
	await Bun.write(join(folderPath, "context", "homepage.md"), "# Orders API\nAn HTTP api over SQL.")

	// the manifest, holding the tree's hash as the commit SHA
	await Bun.write(
		join(folderPath, "manifest.json"),
		JSON.stringify({
			...REPOSITORY,
			githubRepositoryId: 1001,
			defaultBranch: "main",
			homepage: "https://orders-api.example",
			description: "An HTTP api over SQL",
			commitSha: await toFixtureTreeHash(join(folderPath, "tree")),
			releases: [{ tagName: "v1.2.0", name: "1.2.0", publishedAt: "2026-10-01T00:00:00Z" }],
			contextPages: [{ url: "https://orders-api.example", path: "context/homepage.md" }],
		}),
	)
})

// remove the folder and put fetch back
afterEach(() => {
	rmSync(folderPath, { recursive: true, force: true })
	mock.restore()
})

test("every read comes from the folder, and nothing is requested", async () => {
	// the repository by url and by id, at its one commit
	const reader = await createFixtureRepositoryReader(folderPath)
	const metadata = await reader.readRepository(REPOSITORY_URL)
	expect(metadata).toMatchObject({ ...REPOSITORY, githubRepositoryId: 1001, visibility: "public", isArchived: false })
	expect(await reader.readRepositoryById(1001)).toEqual(metadata)
	const commitSha = await reader.readDefaultBranchCommit(metadata)

	// the tree, its files, and its archive under one top folder
	expect((await reader.listTree(REPOSITORY, commitSha)).map((treeEntry) => treeEntry.path)).toEqual([
		".github/workflows/ci.yml",
		"package.json",
		"src/orders.ts",
	])
	const files = await reader.readFiles(REPOSITORY, commitSha, ["src/orders.ts", "missing.ts"])
	expect([...files]).toEqual([["src/orders.ts", TREE_FILES["src/orders.ts"]]])
	const archiveBytes = await new Response(await reader.readArchive(REPOSITORY, commitSha)).bytes()
	const archiveFiles = await new Bun.Archive(archiveBytes).files()
	expect(await archiveFiles.get(`carlnotes-fixtures-orders-api-${commitSha.slice(0, 7)}/src/orders.ts`)?.text()).toBe(
		TREE_FILES["src/orders.ts"],
	)

	// the release with its body, and the context page the manifest lists, while an unlisted url has none
	expect(await reader.readReleases(REPOSITORY, 3)).toEqual([
		{ tagName: "v1.2.0", name: "1.2.0", publishedAt: "2026-10-01T00:00:00Z", body: "Paged the order export." },
	])
	expect(await reader.readContextPages(["https://orders-api.example", "https://orders-api.example/docs"])).toEqual([
		{ url: "https://orders-api.example", text: "# Orders API\nAn HTTP api over SQL." },
	])
	expect(globalThis.fetch).not.toHaveBeenCalled()
})

test("another repository, another commit, and another id read as not found", async () => {
	const reader = await createFixtureRepositoryReader(folderPath)
	const readFailures = await Promise.all([
		reader.readRepository("https://github.com/carlnotes-fixtures/inventory-service").catch((error) => error),
		reader.readRepositoryById(1002).catch((error) => error),
		reader.listTree(REPOSITORY, "0".repeat(64)).catch((error) => error),
	])
	for (const readFailure of readFailures) {
		expect(readFailure).toBeInstanceOf(RepositoryReadError)
		expect((readFailure as RepositoryReadError).failure).toBe("notFound")
	}
})

test("a folder whose tree changed after its manifest is refused", async () => {
	await Bun.write(join(folderPath, "tree", "src", "orders.ts"), "export function listOrders() { return [] }\n")
	const createError = await createFixtureRepositoryReader(folderPath).catch((error) => error)
	expect(createError).toBeInstanceOf(RepositoryReadError)
	expect((createError as RepositoryReadError).message).toContain("not to its manifest's")
})

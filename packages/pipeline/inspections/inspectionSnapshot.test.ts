// inspection snapshot tests over a fixture repository: a snapshot holds the measured inspectable files, its key changes
// with the rules' version, a missing snapshot is written once and encrypted, an old snapshot still reads, a private
// repository's snapshot is its Topic's own, and nothing from the repository runs or reaches a disk
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import fs, { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { toInspectionSnapshotKey } from "@carlnotes/db/inspectionObjectKeys"
import * as store from "@carlnotes/db/store"
import * as childRequests from "@carlnotes/server/childProcessRequest"
import { splitDesignerFiles } from "./dotnetTreeRules"
import {
	createFixtureRepositoryReader,
	type FixtureRepositoryReader,
	toFixtureTreeHash,
} from "./fixtureRepositoryReader"
import { INSPECTABLE_FILE_SIZE_LIMIT_BYTES, toInspectableFiles } from "./inspectableFiles"
import { readInspectionRulebook } from "./inspectionRulebook"
import {
	type InspectionSnapshotOptions,
	readArchivedInspectionFiles,
	readInspectionSnapshot,
	storeInspectionSnapshot,
	toModulePathsHash,
} from "./inspectionSnapshot"
import { readTestModelFiles } from "./packageRepositoryTestFixtures"
import { prepareInspectionSnapshot } from "./prepareInspectionSnapshot"
import { toSnapshotFrame } from "./snapshotStream"

// the fixture repository, its GitHub id, and the child process's script that reads its archive
const REPOSITORY = { githubOwner: "carlnotes-fixtures", githubName: "orders-api", githubRepositoryId: 1001 }
const CHILD_PROCESS_PATH = Bun.fileURLToPath(new URL("./inspectionSnapshotChild.ts", import.meta.url))

// a workspace of two members with an install script, a lockfile, a built file, and a binary image, which a snapshot
// leaves out
const TREE_FILES = {
	"deploy/worker.yaml": `key: |\n  -----BEGIN PRIVATE KEY-----\n  sampleContent43B\n  -----END PRIVATE KEY-----\nkind: Deployment\nPAYMENT_API_KEY: "${["sk", "live", "51Hq8ZtLkPq2Vb7XmN3wRcY4"].join("_")}"\n`,
	"package.json": JSON.stringify({ workspaces: ["packages/*"], scripts: { postinstall: "node install.js" } }),
	"install.js": 'require("fs").writeFileSync("installed.txt", "ran")\n',
	"bun.lock": "{}\n",
	"README.md": "# Orders API\n",
	"AGENTS.md": "Invalid guide\0 [style](docs/style.md)",
	"docs/style.md": "Only the invalid guide links here.",
	"packages/orders/package.json": '{ "name": "orders", "scripts": { "preinstall": "node ../../install.js" } }',
	"packages/orders/src/orders.ts": "export function listOrders() {}\n",
	"packages/orders/dist/orders.js": "export function listOrders(){}\n",
	"packages/billing/package.json": '{ "name": "billing" }',
	"packages/billing/src/invoices.ts": "export function listInvoices() {}\n",
	"packages/test/package.json": '{"name":"test"}',
	"packages/test/scripts/package.json": '{"name":"scripts"}',
	"packages/test/src/trace.ts": "export const trace = 1",
	"packages/orders/src/__tests__/trace.test.ts": "export const testTrace = 1",
	"packages/billing/logo.png": "\x89PNG\r\n",
}

// the fixture folder, its reader, and the objects stored by key
let folderPath = ""
let reader: FixtureRepositoryReader
let storedObjects: Map<string, Uint8Array>

// a fixture of its own for each test, and an object store in memory
beforeEach(async () => {
	folderPath = mkdtempSync(join(tmpdir(), "inspection-snapshot-"))
	reader = await commitFixtureFiles(TREE_FILES)

	// the object store's reads and writes go to the map
	storedObjects = new Map()
	spyOn(store, "attachmentExists").mockImplementation(async (key) => storedObjects.has(key))
	spyOn(store, "getAttachmentBytes").mockImplementation(async (key) => storedObjects.get(key) ?? new Uint8Array())
	spyOn(store, "uploadAttachment").mockImplementation(async (key, bytes) => {
		storedObjects.set(key, bytes)
	})
})

// remove the fixture and put back every spy
afterEach(() => {
	rmSync(folderPath, { recursive: true, force: true })
	mock.restore()
})

// add files to the fixture's tree, and return a reader of the new commit
async function commitFixtureFiles(treeFiles: Record<string, string>): Promise<FixtureRepositoryReader> {
	for (const [path, text] of Object.entries(treeFiles)) {
		await Bun.write(join(folderPath, "tree", path), text)
	}

	// the manifest, holding the tree's hash as the commit SHA
	await Bun.write(
		join(folderPath, "manifest.json"),
		JSON.stringify({
			...REPOSITORY,
			defaultBranch: "main",
			homepage: null,
			description: null,
			commitSha: await toFixtureTreeHash(join(folderPath, "tree")),
			releases: [],
			contextPages: [],
		}),
	)
	return createFixtureRepositoryReader(folderPath)
}

test("report unsafe Swift settings as gaps and keep the other files at the same pin", async () => {
	reader = await commitFixtureFiles({
		"Info.plist": "bplist00opaque-value",
		"App.xcconfig": 'AUTH_TOKEN = "unfinished',
		"Keys.plist": "<key>ApiKey</key><string>unfinished",
		"App.swift": "struct App {}",
	})
	const onMissing = mock()
	const selectedPaths = ["App.swift", "Info.plist", "App.xcconfig", "Keys.plist"]
	// Withdraw unsafe bytes before snapshot reuse or film excerpts.
	const files = await prepareInspectionSnapshot({
		...(await toSnapshotOptions(null)),
		selectedPaths,
		onMissing,
		inspectionKind: "security",
	})
	expect([...files.keys()]).toEqual(["App.swift"])
	expect(onMissing).toHaveBeenCalledWith(selectedPaths.slice(1))
})

test("historical Quality grading requires the exact file rules even when only a different archive survives", async () => {
	// Retain an archive on the checkpoint key, which used a different version from the source files.
	const pinned = {
		...(await toSnapshotOptions(null)),
		startedAt: new Date("2026-12-09T22:00:00Z"),
		inspectionKind: "quality" as const,
	}
	const snapshotKey = (version: number): string =>
		toInspectionSnapshotKey({
			...pinned,
			githubRepositoryId: REPOSITORY.githubRepositoryId,
			repositoryVisibility: "public",
			modulePathsHash: toModulePathsHash(null, version),
		})
	const bytes = await new Bun.Archive({ "src/app.ts": "original" }).bytes()
	storedObjects.set(snapshotKey(1), bytes)
	// Reject a shared key from before the Performance policy changed.
	const performancePin = {
		...pinned,
		inspectionKind: "performance" as const,
		startedAt: new Date("2026-12-16T16:00:00Z"),
	}
	expect((await readArchivedInspectionFiles(performancePin, toModulePathsHash(null))).size).toBe(0)
	expect((await readArchivedInspectionFiles(pinned, toModulePathsHash(null))).size).toBe(0)
	// Recover only the matching selection, and leave unverifiable pins ungraded.
	storedObjects.set(snapshotKey(3), bytes)
	expect((await readArchivedInspectionFiles(pinned, toModulePathsHash(null))).get("src/app.ts")).toBe("original")
	expect((await readArchivedInspectionFiles(pinned, undefined)).size).toBe(0)
	expect(
		(await readArchivedInspectionFiles({ ...pinned, inspectionKind: "performance" }, toModulePathsHash(null, 2))).size,
	).toBe(0)
})

test("a missing Git attribute scope is retried on the next snapshot read", async () => {
	// Keep the same pin and change only the availability of directory rules.
	const options = { ...(await toSnapshotOptions(null)), inspectionKind: "performance" as const }
	const entries = await reader.listTree(options.repository, options.commitSha)
	const omittedPath = "packages/orders/src/orders.ts"
	const missing = mock()
	spyOn(reader, "listTree")
		.mockResolvedValueOnce(
			entries.map((entry) => (entry.path === omittedPath ? { ...entry, isAttributeScopeMissing: true } : entry)),
		)
		.mockResolvedValue(entries)
	// A partial selection remains available without becoming the reusable snapshot.
	const partial = await readInspectionSnapshot({ ...options, onMissing: missing })
	expect(missing).toHaveBeenCalledWith([omittedPath])
	expect(partial.has(omittedPath)).toBe(false)
	expect(storedObjects.size).toBe(0)
	expect((await readInspectionSnapshot(options)).has(omittedPath)).toBe(true)
	expect(storedObjects.size).toBe(1)
})

test("Quality retains Python requirements and constraints while hiding private index credentials from tools", async () => {
	const options = await toSnapshotOptions(null)
	const declarations = new Map([
		["requirements.txt", "-c constraints.txt\nrequests"],
		["constraints.txt", "requests==2.31.0"],
		["requirements-dev.in", "--index-url https://user:kettle@local.invalid/simple/"],
		["Pipfile", '[[source]]\nurl = "https://private-token@local.invalid/simple/"'],
	])
	// Recover each file at the original pin and run the real guide filter.
	spyOn(reader, "readFiles").mockResolvedValue(declarations)
	const files = await prepareInspectionSnapshot({
		...options,
		inspectionKind: "quality",
		selectedPaths: [...declarations.keys()],
	})
	const visible = readTestModelFiles("quality", files)
	expect(files).toEqual(declarations)
	expect(visible.get("requirements.txt")).toContain("requests")
	expect(visible.get("constraints.txt")).toBe("requests==2.31.0")
	expect(visible.get("Pipfile")).not.toContain("private-token")
	expect(visible.get("requirements-dev.in")).not.toMatch(/user|kettle|local\.invalid/)
})

test("a hard archive reader exit preserves only complete selected files already delivered", async () => {
	// Simulate losing the reader after one valid entry and before the final reply.
	const options = await toSnapshotOptions(null)
	const snapshotFrames = [
		toSnapshotFrame("src/keep.ts", "export const kept = true"),
		toSnapshotFrame("src/other.ts", "unselected"),
		toSnapshotFrame("src/keep.ts", "duplicate"),
		// the exit cuts the last file short
		toSnapshotFrame("src/missing.ts", "export const missing = true").subarray(0, 24),
	]
	spyOn(childRequests, "runChildProcessRequest").mockImplementation(async ({ readOutput }) => {
		readOutput?.(new Blob(snapshotFrames as BlobPart[]).stream())
		throw new Error("killed")
	})
	// Leave pinned recovery unavailable so a missing final reply cannot hide a lost file.
	spyOn(reader, "readArchive").mockResolvedValue(new ReadableStream<Uint8Array>())
	const readFiles = spyOn(reader, "readFiles").mockResolvedValue(new Map())
	const onMissing = mock()
	const files = await prepareInspectionSnapshot({
		...options,
		selectedPaths: ["src/keep.ts", "src/missing.ts"],
		onMissing,
	})
	expect([...files]).toEqual([["src/keep.ts", "export const kept = true"]])
	expect(readFiles).toHaveBeenCalledTimes(1)
	expect(onMissing).toHaveBeenCalledWith(["src/missing.ts"])
})

test("a snapshot holds the inspectable files that the tree measured, with their text", async () => {
	// the whole repository's snapshot
	const snapshotOptions = await toSnapshotOptions(null)
	const files = await readInspectionSnapshot(snapshotOptions)

	// the same paths as the measure, and each file's text as the tree holds it
	const treeEntries = await reader.listTree(REPOSITORY, snapshotOptions.commitSha)
	const measuredPaths = toInspectableFiles({ treeEntries, modulePaths: null }).files.map((file) => file.path)
	expect([...files.keys()].toSorted()).toEqual(measuredPaths.toSorted())
	expect(files.get("packages/orders/src/orders.ts")).toBe(TREE_FILES["packages/orders/src/orders.ts"])
	expect(files.has("bun.lock")).toBe(false)
	expect(files.has("packages/orders/dist/orders.js")).toBe(false)
	expect(files.has("packages/billing/logo.png")).toBe(false)
})

test("a snapshot stores the large designer file of a data model apart from the files to inspect", async () => {
	// an app with a data model, whose designer file is larger than any file that an Inspection reads
	const largeText = "// written by a tool\n".repeat(15_000)
	reader = await commitFixtureFiles({
		"src/Shop.dbml": "<Database />",
		"src/Shop.designer.cs": largeText,
		"src/Orders.cs": largeText,
		"src/Shop.cs": "public partial class ShopDataContext { }",
	})

	// the first read stores the snapshot, and the second one takes it from storage
	const snapshotOptions = await toSnapshotOptions(null)
	for (const storedFiles of [
		await readInspectionSnapshot(snapshotOptions),
		await readInspectionSnapshot(snapshotOptions),
	]) {
		const { snapshotFiles, designerFiles } = splitDesignerFiles(storedFiles)
		expect([...designerFiles]).toEqual([["src/Shop.designer.cs", largeText]])
		expect([...snapshotFiles.keys()].filter((path) => path.startsWith("src/"))).toEqual(["src/Shop.cs"])
	}
	expect(storedObjects.size).toBe(1)
})

test("a snapshot of picked module paths holds those modules' files alone", async () => {
	const files = await readInspectionSnapshot(await toSnapshotOptions(["packages/orders"]))
	expect([...files.keys()].toSorted()).toEqual(["packages/orders/package.json", "packages/orders/src/orders.ts"])
})

test("a fresh snapshot and a stored snapshot give the Skills an empty text for a lockfile that is too large", async () => {
	// the picked module's lockfile is over the size limit, and the root's lockfile is not
	reader = await commitFixtureFiles({ "packages/orders/package-lock.json": "{}".padEnd(250_000) })
	const snapshotOptions = { ...(await toSnapshotOptions(["packages/orders"])), inspectionKind: "security" as const }

	// read twice. the first read stores the snapshot, and the second read takes the snapshot from storage
	const snapshotReads = []
	for (let readCount = 0; readCount < 2; readCount++) {
		const skillFiles = new Map<string, string>()
		snapshotReads.push([await readInspectionSnapshot({ ...snapshotOptions, skillFiles }), skillFiles] as const)
	}

	// expect both reads to leave the lockfile out of the inspected files and to give the Skills an empty text
	for (const [snapshotFiles, skillFiles] of snapshotReads) {
		expect(snapshotFiles.has("packages/orders/src/orders.ts")).toBe(true)
		expect(snapshotFiles.has("packages/orders/package-lock.json")).toBe(false)
		expect(skillFiles.get("packages/orders/package-lock.json")).toBe("")
		expect(skillFiles.get("bun.lock")).toBe("{}\n")
	}
	expect(storedObjects.size).toBe(1)
})

test("Tech Stack includes test-only manifests and excludes test calls after a Performance snapshot", async () => {
	// Read the same public repository under both sets of file rules.
	const snapshotOptions = await toSnapshotOptions(null)
	const performanceSnapshot = await readInspectionSnapshot(snapshotOptions)
	const techStackSnapshot = await readInspectionSnapshot({ ...snapshotOptions, inspectionKind: "upgrades" })
	for (const path of [
		"packages/test/package.json",
		"packages/test/scripts/package.json",
		"packages/test/src/trace.ts",
		"packages/orders/src/__tests__/trace.test.ts",
	]) {
		expect(performanceSnapshot.has(path)).toBe(false)
		expect(techStackSnapshot.has(path)).toBe(path.endsWith("package.json"))
	}
	expect(techStackSnapshot.has("packages/orders/dist/orders.js")).toBe(false)
})

test("a changed version of the inspectable file rules gives a new key", () => {
	// the hash holds the rules' version, and the module paths in any order
	const modulePaths = ["packages/orders", "packages/billing"]
	expect(toModulePathsHash(modulePaths, 1)).not.toBe(toModulePathsHash(modulePaths, 2))
	expect(toModulePathsHash(modulePaths)).toBe(toModulePathsHash(modulePaths.toReversed()))
	expect(toModulePathsHash(null)).not.toBe(toModulePathsHash(modulePaths))

	// the key holds the hash
	const keyOptions = { githubRepositoryId: 1001, repositoryVisibility: "public", topicId: "topic-1", commitSha: "abc" }
	const firstKey = toInspectionSnapshotKey({ ...keyOptions, modulePathsHash: toModulePathsHash(modulePaths, 1) })
	const secondKey = toInspectionSnapshotKey({ ...keyOptions, modulePathsHash: toModulePathsHash(modulePaths, 2) })
	expect(firstKey).not.toBe(secondKey)
})

test("a reader with no snapshot writes one, and the next read takes it from storage", async () => {
	// the first read writes the snapshot under its key
	const snapshotOptions = await toSnapshotOptions(null)
	const firstFiles = await readInspectionSnapshot(snapshotOptions)
	const snapshotKey = toInspectionSnapshotKey({
		githubRepositoryId: REPOSITORY.githubRepositoryId,
		repositoryVisibility: "public",
		topicId: "topic-1",
		commitSha: snapshotOptions.commitSha,
		modulePathsHash: toModulePathsHash(null),
	})
	expect([...storedObjects.keys()]).toEqual([snapshotKey])

	// the stored object is encrypted, so none of the files' text is in it
	const storedBytes = Buffer.from(storedObjects.get(snapshotKey) ?? [])
	expect(storedBytes.subarray(0, "enc2:".length).toString()).toBe("enc2:")
	expect(storedBytes.includes(Buffer.from("Orders API"))).toBe(false)

	// the next read and a store take the stored snapshot, and nothing reads the archive again
	const readArchiveSpy = spyOn(reader, "readArchive")
	expect(await readInspectionSnapshot(snapshotOptions)).toEqual(firstFiles)
	await storeInspectionSnapshot(snapshotOptions)
	expect(store.uploadAttachment).toHaveBeenCalledTimes(1)
	expect(readArchiveSpy).not.toHaveBeenCalled()
})

test("a snapshot stored twice for one commit and module paths is one object", async () => {
	const snapshotOptions = await toSnapshotOptions(["packages/api"])
	await storeInspectionSnapshot(snapshotOptions)
	await storeInspectionSnapshot(snapshotOptions)
	expect(storedObjects.size).toBe(1)
	expect(store.uploadAttachment).toHaveBeenCalledTimes(1)
})

test("a snapshot stored before snapshots were encrypted reads as it is", async () => {
	// the snapshot written once, then stored again as its plain gzipped tar
	const snapshotOptions = await toSnapshotOptions(null)
	const files = await readInspectionSnapshot(snapshotOptions)
	const [snapshotKey = ""] = storedObjects.keys()
	storedObjects.set(snapshotKey, await new Bun.Archive(Object.fromEntries(files), { compress: "gzip" }).bytes())

	// the read takes the plain object and writes nothing
	expect(await readInspectionSnapshot(snapshotOptions)).toEqual(files)
	expect(store.uploadAttachment).toHaveBeenCalledTimes(1)
})

test("two Topics of a private repository read their own snapshots, and of a public one share one", async () => {
	// each Topic stores the private repository's snapshot under its own key
	await storeInspectionSnapshot(await toSnapshotOptions(null, { topicId: "topic-1", visibility: "private" }))
	await storeInspectionSnapshot(await toSnapshotOptions(null, { topicId: "topic-2", visibility: "private" }))
	const privateKeys = [...storedObjects.keys()]
	expect(privateKeys).toHaveLength(2)
	expect(privateKeys[0]?.startsWith("inspections/snapshots/1001/topics/topic-1/")).toBe(true)
	expect(privateKeys[1]?.startsWith("inspections/snapshots/1001/topics/topic-2/")).toBe(true)

	// the two Topics of a public repository store one snapshot that both read
	storedObjects.clear()
	await storeInspectionSnapshot(await toSnapshotOptions(null, { topicId: "topic-1", visibility: "public" }))
	await storeInspectionSnapshot(await toSnapshotOptions(null, { topicId: "topic-2", visibility: "public" }))
	expect(storedObjects.size).toBe(1)
})

test("a read writes no file to a disk and starts no process but the archive's reader", async () => {
	// every way this process could write a file, and every process it starts
	const writeSpies = [
		spyOn(Bun, "write"),
		spyOn(fs, "writeFileSync"),
		spyOn(fs, "createWriteStream"),
		spyOn(fs.promises, "writeFile"),
	]
	const spawnSpy = spyOn(Bun, "spawn")

	// write the snapshot, then read it back
	const snapshotOptions = await toSnapshotOptions(null)
	await readInspectionSnapshot(snapshotOptions)
	await readInspectionSnapshot(snapshotOptions)
	for (const writeSpy of writeSpies) {
		expect(writeSpy).not.toHaveBeenCalled()
	}

	// one process read the archive, and the install script never ran
	expect(spawnSpy.mock.calls.map(([command]) => command)).toEqual([[process.execPath, CHILD_PROCESS_PATH]])
	expect(await Bun.file(join(folderPath, "tree", "installed.txt")).exists()).toBe(false)
	expect(await Bun.file("installed.txt").exists()).toBe(false)
})

// the snapshot of the fixture's one commit, at the module paths, for a Topic of the repository at a visibility
async function toSnapshotOptions(
	modulePaths: string[] | null,
	{ topicId = "topic-1", visibility = "public" } = {},
): Promise<InspectionSnapshotOptions> {
	const commitSha = await reader.readDefaultBranchCommit({ ...REPOSITORY, defaultBranch: "main" })
	return { reader, topicId, repository: { ...REPOSITORY, visibility }, commitSha, modulePaths }
}

test("fresh and cached Quality reads omit invalid guides and their links", async () => {
	// read fresh and cached snapshots
	const options = { ...(await toSnapshotOptions(null)), inspectionKind: "quality" as const }
	const first = await readInspectionSnapshot(options)
	const cached = await readInspectionSnapshot(options)
	for (const files of [first, cached]) {
		// check that both snapshots omit the invalid rulebook and its linked guide
		expect(files.has("AGENTS.md")).toBe(false)
		expect(files.has("docs/style.md")).toBe(false)
		expect(readInspectionRulebook(files)).toEqual([])
	}
})

test("Performance v2 measures release definitions once and keeps module, byte and file exclusions", () => {
	// Existing config extensions and new process files share the same selection.
	const paths = [
		"Dockerfile",
		"Dockerfile.worker",
		"api.Dockerfile",
		"Procfile",
		"Procfile.production",
		"Jenkinsfile",
		".github/workflows/release.yml",
		".gitlab-ci.yml",
		"infra/northflank/release-main.json",
		"k8s/deployment.yaml",
		"fly.toml",
		"render.yaml",
		"main.tf",
		"worker.tf.json",
		"worker.ts",
		"queue.py",
	]
	const treeEntries = [
		...paths,
		".terraform/cache.tf",
		"prod.tfvars.json",
		"terraform.tfstate.json",
		"test/Procfile",
		"dist/Dockerfile",
		"thing.tfplan",
		"node_modules/x/service.tf",
	].map((path) => ({ path: `app/${path}`, size: 10 }))
	treeEntries.push(
		{ path: "other/Dockerfile", size: 9 },
		{ path: "app/large.tf", size: INSPECTABLE_FILE_SIZE_LIMIT_BYTES + 1 },
		{ path: "Dockerfile", size: 2 },
	)
	const selection = { treeEntries, modulePaths: ["app"], memberPaths: ["app", "other"] }
	const result = toInspectableFiles({ ...selection, inspectionKind: "performance" })
	expect(result.files.map((row) => row.path)).toEqual(paths.map((path) => `app/${path}`))
	expect(result.inspectableBytes).toBe(paths.length * 10)
	expect(toInspectableFiles({ ...selection, inspectionKind: "performance", modulePaths: ["."] }).files).toEqual([
		{ path: "Dockerfile", size: 2 },
	])
	expect(
		toInspectableFiles({ ...selection, inspectionKind: "security" }).files.some((row) => row.path === "app/Procfile"),
	).toBe(true)

	// A quote and checkpoint for Performance change, while all other selection hashes stay stable.
	expect(toModulePathsHash(null, "performance")).toBe(toModulePathsHash(null, 2))
	for (const kind of ["quality", "security", "upgrades"] as const) {
		expect(toModulePathsHash(null, kind)).toBe(toModulePathsHash(null, 1))
	}
})

test("Performance masks the same configuration on fresh and cached reads before any derivative sees it", async () => {
	// prepare the performance snapshot
	const options = { ...(await toSnapshotOptions(null)), inspectionKind: "performance" as const }
	for (const files of [await readInspectionSnapshot(options), await readInspectionSnapshot(options)]) {
		const yaml = files.get("deploy/worker.yaml")
		// check the masked deployment file and its line count
		expect(yaml?.split("\n")[4]).toBe("kind: Deployment")
		expect(yaml).not.toContain("sampleContent43B")
		expect(yaml).toContain("••••RcY4")
		expect(yaml).not.toContain("51Hq8ZtLkPq")
		expect(yaml?.split("\n")).toHaveLength(TREE_FILES["deploy/worker.yaml"].split("\n").length)
	}
})

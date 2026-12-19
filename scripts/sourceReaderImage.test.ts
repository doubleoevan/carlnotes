// the source reader's image: the tag covers each crate file's path and bytes but cargo's output, and the pull
// responds to the registry's challenge, picks this architecture's build, follows the storage redirect without the
// token, checks the layer's digest and writes an executable binary
import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isBinaryAtCrateVersion, pullSourceReader, toSourceReaderTag } from "./sourceReaderImage"

// a folder for every file the tests write, removed after the tests
const TEST_FOLDER = mkdtempSync(join(tmpdir(), "source-reader-image-"))
afterAll(() => rmSync(TEST_FOLDER, { recursive: true, force: true }))

// the image, its tag, and the registry's and its storage's addresses that the fake registry serves
const IMAGE = "ghcr.io/example/carlnotes/source-reader"
const TAG = "0123abcd"
const REPOSITORY_URL = "https://ghcr.io/v2/example/carlnotes/source-reader"
const STORAGE_URL = "https://storage.example/layer"

// a binary that prints the version line of the crate at 0.1.0
const BINARY_TEXT = "#!/bin/sh\necho 'source-reader 0.1.0 rules 1'\n"

// a repository root holding a crate whose Cargo.toml has the version, and a file of its own
function writeCrate(repositoryName: string, version = "0.1.0"): string {
	// write the crate's Cargo.toml and one source file below the root
	const repositoryRoot = join(TEST_FOLDER, repositoryName)
	mkdirSync(join(repositoryRoot, "crates/source-reader/src"), { recursive: true })
	writeFileSync(join(repositoryRoot, "crates/source-reader/Cargo.toml"), `[package]\nversion = "${version}"\n`)
	writeFileSync(join(repositoryRoot, "crates/source-reader/src/main.rs"), "fn main() {}\n")
	return repositoryRoot
}

// the sha256 digest of some bytes, as a registry names a blob
function toDigest(bytes: Uint8Array | string): string {
	return `sha256:${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}`
}

// a gzipped layer that holds the binary at its root, as the published image's one layer does
function writeLayer(): Uint8Array<ArrayBuffer> {
	// write the binary in a folder of its own, then archive it and read the archive
	const layerFolder = mkdtempSync(join(TEST_FOLDER, "layer-"))
	writeFileSync(join(layerFolder, "source-reader"), BINARY_TEXT, { mode: 0o755 })
	Bun.spawnSync(["tar", "-czf", "layer.tgz", "source-reader"], { cwd: layerFolder })
	return new Uint8Array(readFileSync(join(layerFolder, "layer.tgz")))
}

// the fake registry's request handler, and each request it received with its authorization header
type FakeRegistry = {
	sendRequest: (url: string, requestInit?: RequestInit) => Promise<Response>
	sentRequests: { url: string; authorization: string | null }[]
}

// a registry that asks for a token, serves the tag as one image or as an index, and sends its blobs to storage
function createFakeRegistry({
	layerBytes,
	architecture = "amd64",
	isIndex = false,
}: {
	layerBytes: Uint8Array<ArrayBuffer>
	architecture?: string
	isIndex?: boolean
}): FakeRegistry {
	// build the image's config and manifest, and an index that names the image for its architecture
	const configText = JSON.stringify({ architecture, os: "linux" })
	const manifestText = JSON.stringify({
		mediaType: "application/vnd.oci.image.manifest.v1+json",
		config: { digest: toDigest(configText) },
		layers: [{ digest: toDigest(layerBytes) }],
	})
	const indexText = JSON.stringify({
		manifests: [
			{ digest: "sha256:other", platform: { os: "linux", architecture: "s390x" } },
			{ digest: toDigest(manifestText), platform: { os: "linux", architecture } },
		],
	})

	// serve each request the pull sends, and keep each one with its authorization header
	const sentRequests: FakeRegistry["sentRequests"] = []
	const sendRequest = async (url: string, requestInit?: RequestInit): Promise<Response> => {
		// record the request
		const authorization = new Headers(requestInit?.headers).get("authorization")
		sentRequests.push({ url, authorization })

		// return a token from the realm, and challenge a registry request that has no token
		if (url.startsWith("https://ghcr.io/token")) {
			return Response.json({ token: "pull-token" })
		}
		if (url.startsWith(REPOSITORY_URL) && authorization !== "Bearer pull-token") {
			const challenge = `Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:example:pull"`
			return new Response("", { status: 401, headers: { "www-authenticate": challenge } })
		}

		// serve the tag, the manifest by digest, the config, the layer's redirect, and the layer in storage
		const responseByUrl: Record<string, () => Response> = {
			[`${REPOSITORY_URL}/manifests/${TAG}`]: () => new Response(isIndex ? indexText : manifestText),
			[`${REPOSITORY_URL}/manifests/${toDigest(manifestText)}`]: () => new Response(manifestText),
			[`${REPOSITORY_URL}/blobs/${toDigest(configText)}`]: () => new Response(configText),
			[`${REPOSITORY_URL}/blobs/${toDigest(layerBytes)}`]: () =>
				new Response("", { status: 307, headers: { location: STORAGE_URL } }),
			[STORAGE_URL]: () => new Response(layerBytes),
		}
		return responseByUrl[url]?.() ?? new Response("", { status: 404 })
	}
	return { sendRequest, sentRequests }
}

test("the tag covers each crate file's path and bytes but cargo's output", () => {
	// check that one crate's tag is stable and that cargo's output never changes it
	const repositoryRoot = writeCrate("tagged")
	const tag = toSourceReaderTag(repositoryRoot)
	expect(tag).toMatch(/^[0-9a-f]{64}$/)
	expect(toSourceReaderTag(repositoryRoot)).toBe(tag)
	mkdirSync(join(repositoryRoot, "crates/source-reader/target/release"), { recursive: true })
	writeFileSync(join(repositoryRoot, "crates/source-reader/target/release/source-reader"), "built")
	expect(toSourceReaderTag(repositoryRoot)).toBe(tag)

	// check that another file's bytes or another path changes the tag
	writeFileSync(join(repositoryRoot, "crates/source-reader/src/main.rs"), "fn main() { }\n")
	const editedTag = toSourceReaderTag(repositoryRoot)
	expect(editedTag).not.toBe(tag)
	renameSync(
		join(repositoryRoot, "crates/source-reader/src/main.rs"),
		join(repositoryRoot, "crates/source-reader/src/lib.rs"),
	)
	expect(toSourceReaderTag(repositoryRoot)).not.toBe(editedTag)
})

test.each([false, true])("a pull writes the binary of this architecture's build (index %p)", async (isIndex) => {
	// pull from a registry that serves the tag as one image or as an index
	const layerBytes = writeLayer()
	const registry = createFakeRegistry({ layerBytes, isIndex })
	const destination = join(TEST_FOLDER, `pulled-${isIndex}`)
	expect(
		await pullSourceReader({
			image: IMAGE,
			tag: TAG,
			destination,
			architecture: "amd64",
			sendRequest: registry.sendRequest,
		}),
	).toBe("pulled")

	// check that the binary is executable and that storage never received the registry's token
	expect(await Bun.file(destination).text()).toBe(BINARY_TEXT)
	expect(statSync(destination).mode & 0o111).toBe(0o111)
	expect(registry.sentRequests.find((sentRequest) => sentRequest.url === STORAGE_URL)?.authorization).toBeNull()
})

test("a missing tag or a build for another architecture is missing", async () => {
	// pull a tag that the registry does not have
	const layerBytes = writeLayer()
	const destination = join(TEST_FOLDER, "never-written")
	const registry = createFakeRegistry({ layerBytes })
	expect(
		await pullSourceReader({
			image: IMAGE,
			tag: "other",
			destination,
			architecture: "amd64",
			sendRequest: registry.sendRequest,
		}),
	).toBe("missing")

	// pull from an image and an index that have no arm64 build
	for (const isIndex of [false, true]) {
		const { sendRequest } = createFakeRegistry({ layerBytes, isIndex })
		expect(await pullSourceReader({ image: IMAGE, tag: TAG, destination, architecture: "arm64", sendRequest })).toBe(
			"missing",
		)
	}
})

test("a layer whose bytes differ from its digest throws an error", async () => {
	// return other bytes from storage than the manifest's digest names
	const layerBytes = writeLayer()
	const registry = createFakeRegistry({ layerBytes })
	const sendRequest = async (url: string, requestInit?: RequestInit): Promise<Response> =>
		url === STORAGE_URL ? new Response("tampered") : registry.sendRequest(url, requestInit)
	const destination = join(TEST_FOLDER, "tampered")
	await expect(
		pullSourceReader({ image: IMAGE, tag: TAG, destination, architecture: "amd64", sendRequest }),
	).rejects.toThrow("not sha256:")
})

test("the version check reads the crate's version from its Cargo.toml", () => {
	// check a binary that prints 0.1.0 against a crate at 0.1.0 and at 0.2.0
	const binaryPath = join(TEST_FOLDER, "version-binary")
	writeFileSync(binaryPath, BINARY_TEXT, { mode: 0o755 })
	expect(isBinaryAtCrateVersion({ binaryPath, repositoryRoot: writeCrate("current") })).toBe(true)
	expect(isBinaryAtCrateVersion({ binaryPath, repositoryRoot: writeCrate("newer", "0.2.0") })).toBe(false)

	// check that a binary that cannot start fails the check instead of throwing an error
	const missingBinaryPath = join(TEST_FOLDER, "missing-binary")
	expect(isBinaryAtCrateVersion({ binaryPath: missingBinaryPath, repositoryRoot: writeCrate("unstarted") })).toBe(false)
})

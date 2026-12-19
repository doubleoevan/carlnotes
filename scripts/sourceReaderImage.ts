// the source reader's image: CI publishes the release binary to GHCR in an image that holds only the binary, tagged
// with a sha256 over the crate's files, and the Dockerfile's source-reader stage pulls the binary by the same tag.
// both run this file, so the two tags cannot differ. it imports only Bun and node built-ins, because the stage runs it
// before any install

import { chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// the crate, and cargo's output folder inside it, which the tag never covers
const CRATE_FOLDER = "crates/source-reader"
const CARGO_OUTPUT_FOLDER = "target"

// the binary's name, in the crate's manifest and at the image's root
const BINARY_NAME = "source-reader"

// the media types a registry returns for a tag: an index of one image per platform, or one image
const IMAGE_INDEX_MEDIA_TYPES = [
	"application/vnd.oci.image.index.v1+json",
	"application/vnd.docker.distribution.manifest.list.v2+json",
]
const IMAGE_MANIFEST_MEDIA_TYPES = [
	"application/vnd.oci.image.manifest.v1+json",
	"application/vnd.docker.distribution.manifest.v2+json",
]

// the image platform's name for each architecture that node reports
const IMAGE_ARCHITECTURE_BY_PROCESS_ARCH: Partial<Record<string, string>> = { x64: "amd64", arm64: "arm64" }

// how long the whole pull may take, so a slow or hung registry falls back to compiling instead of waiting
const SOURCE_READER_PULL_TIMEOUT_MS = 60 * 1000

// an image's manifest, or an index of one manifest per platform, and an image's config
type ImageManifest = {
	manifests?: { digest: string; platform?: { os?: string; architecture?: string } }[]
	config?: { digest: string }
	layers?: { digest: string }[]
}
type ImageConfig = { architecture?: string }

// sends one request, which the tests replace
type SendRequest = (url: string, requestInit?: RequestInit) => Promise<Response>

/**
 * Returns the source reader's image tag: a sha256 over the path and bytes of each file in the crate but cargo's output.
 */
export function toSourceReaderTag(repositoryRoot = "."): string {
	// list the crate's files in path order
	const crateFolder = join(repositoryRoot, CRATE_FOLDER)
	const cratePaths = listCrateFiles(crateFolder).sort()

	// hash each file's path and bytes, with a separator so one file's end never reads as the next file's name
	const hasher = new Bun.CryptoHasher("sha256")
	for (const cratePath of cratePaths) {
		const fileBytes = readFileSync(join(crateFolder, cratePath))
		hasher.update(`${cratePath}\0`).update(fileBytes).update("\0")
	}
	return hasher.digest("hex")
}

// the path of every file below the folder, relative to the crate, without cargo's output
function listCrateFiles(crateFolder: string, relativeFolder = ""): string[] {
	return readdirSync(join(crateFolder, relativeFolder), { withFileTypes: true }).flatMap((folderEntry) => {
		// return a file's path, or list the files below a folder
		const cratePath = relativeFolder ? `${relativeFolder}/${folderEntry.name}` : folderEntry.name
		if (cratePath === CARGO_OUTPUT_FOLDER) {
			return []
		}
		return folderEntry.isDirectory() ? listCrateFiles(crateFolder, cratePath) : [cratePath]
	})
}

// the image as host and repository, the tag, where the binary goes, and the parts the tests replace
export type PullSourceReaderOptions = {
	image: string
	tag: string
	destination: string
	architecture?: string
	sendRequest?: SendRequest
}

/**
 * Writes the binary of the image's tag to the destination and returns "pulled", or returns "missing" if the registry
 * has no such tag or no build for this architecture. A rejected request, a layer whose bytes differ from its digest,
 * and an image of more than one layer throw an error.
 */
export async function pullSourceReader({
	image,
	tag,
	destination,
	architecture = IMAGE_ARCHITECTURE_BY_PROCESS_ARCH[process.arch],
	sendRequest = fetch,
}: PullSourceReaderOptions): Promise<"pulled" | "missing"> {
	// read the tag's image, or the image for this architecture if the tag names an index
	const registry = createRegistryReader({ image, sendRequest })
	const imageManifest = await readPlatformManifest({ registry, tag, architecture })
	if (!imageManifest) {
		return "missing"
	}

	// require the image's one layer
	const [layer, ...otherLayers] = imageManifest.layers ?? []
	if (!layer || otherLayers.length > 0) {
		throw new Error(`${image}:${tag} has ${imageManifest.layers?.length ?? 0} layers, not the binary's one`)
	}

	// read the layer's bytes and check them against its digest
	const layerBytes = await registry.readBlob(layer.digest)
	const layerDigest = `sha256:${new Bun.CryptoHasher("sha256").update(layerBytes).digest("hex")}`
	if (layerDigest !== layer.digest) {
		throw new Error(`the layer of ${image}:${tag} reads as ${layerDigest}, not ${layer.digest}`)
	}

	// unpack the layer in a folder of its own
	const layerFolder = mkdtempSync(join(tmpdir(), "source-reader-layer-"))
	try {
		await Bun.write(join(layerFolder, "layer"), layerBytes)
		const unpackRun = Bun.spawnSync(["tar", "-xf", "layer"], { cwd: layerFolder, stderr: "pipe" })
		if (unpackRun.exitCode !== 0 || !existsSync(join(layerFolder, BINARY_NAME))) {
			throw new Error(`could not unpack ${BINARY_NAME} from ${image}:${tag}: ${unpackRun.stderr.toString()}`)
		}

		// copy the binary out as an executable
		copyFileSync(join(layerFolder, BINARY_NAME), destination)
		chmodSync(destination, 0o755)
	} finally {
		rmSync(layerFolder, { recursive: true, force: true })
	}
	return "pulled"
}

// the manifest of the tag's image for the architecture, or null if the tag or a build for the architecture is missing
async function readPlatformManifest({
	registry,
	tag,
	architecture,
}: {
	registry: RegistryReader
	tag: string
	architecture: string | undefined
}): Promise<ImageManifest | null> {
	// read the tag's index or image
	const tagManifest = await registry.readJson<ImageManifest>(`manifests/${tag}`, [
		...IMAGE_INDEX_MEDIA_TYPES,
		...IMAGE_MANIFEST_MEDIA_TYPES,
	])
	if (!tagManifest || !architecture) {
		return null
	}

	// pick this architecture's image from an index, which names each image's platform
	if (tagManifest.manifests) {
		const platformEntry = tagManifest.manifests.find(
			(indexEntry) => indexEntry.platform?.os === "linux" && indexEntry.platform.architecture === architecture,
		)
		return platformEntry
			? registry.readJson<ImageManifest>(`manifests/${platformEntry.digest}`, IMAGE_MANIFEST_MEDIA_TYPES)
			: null
	}

	// read a single image's architecture from its config
	const imageConfig = tagManifest.config
		? await registry.readJson<ImageConfig>(`blobs/${tagManifest.config.digest}`, ["*/*"])
		: null
	return imageConfig?.architecture === architecture ? tagManifest : null
}

// reads one repository of a registry, with the anonymous token the registry asks for
type RegistryReader = {
	readJson: <Value>(registryPath: string, acceptedTypes: string[]) => Promise<Value | null>
	readBlob: (digest: string) => Promise<Uint8Array>
}

// a reader for the image's repository. a host with a port is a local test registry, reached over http
function createRegistryReader({ image, sendRequest }: { image: string; sendRequest: SendRequest }): RegistryReader {
	// build the repository's url, and keep the registry's token and the deadline that every request shares
	const [host = "", ...repositoryPathSegments] = image.split("/")
	const repositoryUrl = `${host.includes(":") ? "http" : "https"}://${host}/v2/${repositoryPathSegments.join("/")}`
	let authorization: string | undefined
	const pullDeadline = AbortSignal.timeout(SOURCE_READER_PULL_TIMEOUT_MS)

	// one request. a challenge reads a token and sends the request again. a redirect goes to storage without the token
	async function sendRegistryRequest(registryPath: string, accept: string): Promise<Response> {
		// send the request with the token once there is one
		const sendToRepository = (): Promise<Response> =>
			sendRequest(`${repositoryUrl}/${registryPath}`, {
				headers: authorization ? { accept, authorization } : { accept },
				redirect: "manual",
				signal: pullDeadline,
			})
		let response = await sendToRepository()

		// respond to the registry's challenge once
		const challenge = response.headers.get("www-authenticate")
		if (response.status === 401 && challenge && !authorization) {
			authorization = `Bearer ${await readRegistryToken({ challenge, sendRequest, signal: pullDeadline })}`
			response = await sendToRepository()
		}

		// follow a redirect to the registry's storage, which takes no registry token
		const redirectLocation = response.headers.get("location")
		if (response.status >= 300 && response.status < 400 && redirectLocation) {
			return sendRequest(new URL(redirectLocation, repositoryUrl).toString(), { signal: pullDeadline })
		}
		return response
	}

	return {
		async readJson<Value>(registryPath: string, acceptedTypes: string[]): Promise<Value | null> {
			// read a missing tag or blob as null
			const response = await sendRegistryRequest(registryPath, acceptedTypes.join(", "))
			if (response.status === 404) {
				return null
			}
			if (!response.ok) {
				throw new Error(`the registry rejected ${registryPath} with HTTP ${response.status}`)
			}
			return (await response.json()) as Value
		},
		async readBlob(digest: string): Promise<Uint8Array> {
			// require the blob that the manifest names
			const response = await sendRegistryRequest(`blobs/${digest}`, "*/*")
			if (!response.ok) {
				throw new Error(`the registry rejected blob ${digest} with HTTP ${response.status}`)
			}
			return new Uint8Array(await response.arrayBuffer())
		},
	}
}

// the anonymous pull token from the realm a registry's Bearer challenge names
async function readRegistryToken({
	challenge,
	sendRequest,
	signal,
}: {
	challenge: string
	sendRequest: SendRequest
	signal: AbortSignal
}): Promise<string> {
	// read the challenge's realm, service and scope
	const challengeFields = Object.fromEntries(
		[...challenge.matchAll(/(\w+)="([^"]*)"/g)].map(([, name = "", value = ""]) => [name, value]),
	)
	if (!challengeFields.realm) {
		throw new Error(`the registry's challenge names no token realm: ${challenge}`)
	}

	// build the realm's url with the service and scope the challenge names
	const tokenUrl = new URL(challengeFields.realm)
	for (const challengeFieldName of ["service", "scope"]) {
		if (challengeFields[challengeFieldName]) {
			tokenUrl.searchParams.set(challengeFieldName, challengeFields[challengeFieldName])
		}
	}

	// request the token
	const response = await sendRequest(tokenUrl.toString(), { signal })
	if (!response.ok) {
		throw new Error(`the registry's token realm rejected a pull token with HTTP ${response.status}`)
	}

	// read the token under either name a registry uses for it
	const tokenBody = (await response.json()) as { token?: string; access_token?: string }
	const token = tokenBody.token ?? tokenBody.access_token
	if (!token) {
		throw new Error("the registry's token realm returned no token")
	}
	return token
}

/**
 * Returns whether the binary prints the version of the crate's manifest, which `--version` prints first.
 */
export function isBinaryAtCrateVersion({
	binaryPath,
	repositoryRoot = ".",
}: {
	binaryPath: string
	repositoryRoot?: string
}): boolean {
	// read the crate's version
	const crateManifest = Bun.TOML.parse(readFileSync(join(repositoryRoot, CRATE_FOLDER, "Cargo.toml"), "utf8")) as {
		package?: { version?: string }
	}

	// run the binary for its own line, which starts with its name and version
	try {
		const versionRun = Bun.spawnSync([binaryPath, "--version"], { stderr: "pipe" })
		return (
			versionRun.exitCode === 0 &&
			versionRun.stdout.toString().startsWith(`${BINARY_NAME} ${crateManifest.package?.version} `)
		)
	} catch {
		// a binary that cannot start throws an error
		return false
	}
}

// print the tag, or pull the binary that the crate's tag names and check that it runs. a failed pull exits with code 1,
// and the Dockerfile then compiles the crate
if (import.meta.main) {
	// read the command and its arguments, and print the tag for the tag command
	const [command, image, destination] = Bun.argv.slice(2)
	if (command === "tag") {
		console.info(toSourceReaderTag())
		process.exit(0)
	}

	// print the usage for any other command than a pull with its two arguments
	if (command !== "pull" || !image || !destination) {
		console.error("usage: bun scripts/sourceReaderImage.ts tag | pull <image> <destination>")
		process.exit(1)
	}

	// pull the tag. a missing tag or build exits
	const tag = toSourceReaderTag()
	try {
		const pullResult = await pullSourceReader({ image, tag, destination })
		if (pullResult === "missing") {
			console.warn(`${image}:${tag} is missing or has no build for ${process.arch}`)
			process.exit(1)
		}

		// run the binary, and delete one that fails or prints another version
		if (!isBinaryAtCrateVersion({ binaryPath: destination })) {
			rmSync(destination, { force: true })
			console.warn(`the binary of ${image}:${tag} does not run or prints another version`)
			process.exit(1)
		}

		// report the pull
		console.info(`pulled the source reader from ${image}:${tag}`)
	} catch (error) {
		console.warn(`could not pull ${image}:${tag}`, error)
		process.exit(1)
	}
}

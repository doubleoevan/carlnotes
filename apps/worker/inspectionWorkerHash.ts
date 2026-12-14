// the inspection worker hash: a sha256 over every file that the inspections queue group's worker reaches from its
// entry, by a static import or a `new URL` of a literal path, with the image's build inputs, the migrations journal,
// and the ids of the encryption keys it runs with

import { readFileSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { readEncryptionKeyRing } from "@carlnotes/server/encryptionKeys"

// the repository root, two folders above this file
const REPOSITORY_ROOT = join(import.meta.dir, "..", "..")

// the worker's entry, and the inspections queue group's Workers, which the entry loads by a dynamic import that the
// walk does not follow
const INSPECTION_WORKER_ENTRIES = ["apps/worker/temporal.ts", "apps/worker/inspectionWorkers.ts"]

// the files outside the import closure that change what the image runs: the lockfile, the Dockerfile and its Bun
// version, the root manifest, and the migrations journal, which a new migration changes
const REQUIRED_BUILD_INPUTS = [
	"bun.lock",
	"Dockerfile",
	".bun-version",
	"package.json",
	"packages/db/migrations/meta/_journal.json",
]

// the build inputs that the image holds as many files: each workspace's manifest and the patches the install applies
const BUILD_INPUT_GLOBS = ["{apps,packages}/*/package.json", "patches/*"]

// a `new URL("<literal path>", import.meta.url)`, which loads a file by its path, as a Worker's workflow file and a
// child process's script do
const LITERAL_URL_PATTERN = /new URL\(\s*["'`]([^"'`$]+)["'`]\s*,\s*import\.meta\.url\s*\)/g

// a file whose imports the walk reads. any other file, a prompt or a JSON file, is hashed as it is
const SCRIPT_FILE_PATTERN = /\.[cm]?[jt]sx?$/

/**
 * Returns the inspection worker hash of the repository's files, hashing the bytes that a reader returns for each file
 * and the ids of the encryption keys in ENCRYPTION_KEYS. A file that the walk cannot read or resolve throws an error,
 * so the hash is never computed over part of the closure.
 */
export function readInspectionWorkerHash({
	readHashedFile = readFileSync,
}: {
	readHashedFile?: (path: string) => Buffer
} = {}): string {
	// every hashed path, sorted, so the hash does not depend on the order of the walk
	const hashedPaths = [...new Set([...findInspectionWorkerClosure(), ...findBuildInputPaths()])].sort()

	// each path and its bytes, with a separator so one file's end never reads as the next file's name
	const hasher = new Bun.CryptoHasher("sha256")
	for (const path of hashedPaths) {
		hasher
			.update(path)
			.update("\0")
			.update(readHashedFile(join(REPOSITORY_ROOT, path)))
			.update("\0")
	}

	// the encryption key ids in their order, never the keys, so adding or removing a key deploys the replicas that read
	// ENCRYPTION_KEYS only at their start
	hasher.update([...readEncryptionKeyRing().keysById.keys()].join(","))
	return hasher.digest("hex")
}

/**
 * Returns the repository paths that the inspections queue group's worker loads: each file its entries reach through a
 * static import or a `new URL` of a literal path, outside node_modules. A dynamic import is not followed.
 */
export function findInspectionWorkerClosure(): string[] {
	// a transpiler for each syntax reads the files' imports
	const tsTranspiler = new Bun.Transpiler({ loader: "ts" })
	const tsxTranspiler = new Bun.Transpiler({ loader: "tsx" })
	const closure = new Set<string>()
	const pendingPaths = INSPECTION_WORKER_ENTRIES.map((entry) => join(REPOSITORY_ROOT, entry))

	// walk each file once
	for (let path = pendingPaths.pop(); path !== undefined; path = pendingPaths.pop()) {
		if (closure.has(path)) {
			continue
		}

		// a prompt or a JSON file loads nothing
		closure.add(path)
		if (!SCRIPT_FILE_PATTERN.test(path)) {
			continue
		}

		// add the repository files that the script loads
		const transpiler = path.endsWith("x") ? tsxTranspiler : tsTranspiler
		for (const specifier of findLoadedSpecifiers(readFileSync(path, "utf8"), transpiler)) {
			const resolvedPaths = resolveSpecifierPaths(specifier, dirname(path))
			pendingPaths.push(...resolvedPaths.filter(isRepositoryFile))
		}
	}

	// the closure as sorted repository paths
	return [...closure].map((path) => relative(REPOSITORY_ROOT, path)).sort()
}

// the build inputs: the required ones, whose read throws an error if one is missing, and each file the globs find
function findBuildInputPaths(): string[] {
	const globbedPaths = BUILD_INPUT_GLOBS.flatMap((pattern) => [...new Bun.Glob(pattern).scanSync(REPOSITORY_ROOT)])
	return [...REQUIRED_BUILD_INPUTS, ...globbedPaths]
}

// the specifiers a file loads statically: its imports and requires, and its literal `new URL` paths, read from the
// transpiled file if the scan cannot read the source
function findLoadedSpecifiers(source: string, transpiler: Bun.Transpiler): string[] {
	// the transpiled file has no comments, so a url that a comment names is not read as a load
	const transpiledSource = transpiler.transformSync(source)

	// the imports, read from the transpiled file if the scan cannot read the source
	let imports: ReturnType<Bun.Transpiler["scanImports"]>
	try {
		imports = transpiler.scanImports(source)
	} catch {
		imports = transpiler.scanImports(transpiledSource)
	}

	// the static imports, then the literal url paths
	const importedSpecifiers = imports.filter(({ kind }) => kind !== "dynamic-import").map(({ path }) => path)
	const urlSpecifiers = [...transpiledSource.matchAll(LITERAL_URL_PATTERN)].flatMap(([, specifier]) => specifier ?? [])
	return [...importedSpecifiers, ...urlSpecifiers]
}

// the files a specifier loads: the one file it resolves to, or every file under a folder that a literal url names
function resolveSpecifierPaths(specifier: string, fromDirectory: string): string[] {
	if (!specifier.endsWith("/")) {
		return [Bun.resolveSync(specifier, fromDirectory)]
	}
	const folder = join(fromDirectory, specifier)
	return [...new Bun.Glob("**/*").scanSync(folder)].map((filePath) => join(folder, filePath))
}

// whether a resolved path is a file of the repository and not of an installed package or a built-in module
function isRepositoryFile(resolvedPath: string): boolean {
	return resolvedPath.startsWith(`${REPOSITORY_ROOT}${sep}`) && !resolvedPath.includes(`${sep}node_modules${sep}`)
}

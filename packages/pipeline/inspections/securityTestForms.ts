import { posix } from "node:path"
import type { TestForm } from "@carlnotes/contracts/securityProof"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { readSourceBatch } from "./inspectionSourceReader"
import { packageLockfileNames, parsePnpmLock } from "./packageLockfiles"
import type { RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"

// Restrict matches to direct declarations in the file's own build.
const languages = [
	{
		source: /\.(?:[cm]?[jt]sx?|vue|svelte)$/,
		manifest: /^package\.json$/,
		names: ["fast-check", "@fast-check/vitest", "@fast-check/jest"],
	},
	{
		source: /\.py$/,
		manifest: /^(?:pyproject\.toml|requirements(?:[-.][\w-]+)?\.txt|Pipfile|setup\.cfg)$/,
		names: ["hypothesis"],
	},
	{ source: /\.rs$/, manifest: /^Cargo\.toml$/, names: ["proptest", "quickcheck"] },
	{
		source: /\.(?:java|kt|kts)$/,
		manifest: /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/,
		names: [
			"net.jqwik:jqwik",
			"net.jqwik:jqwik-api",
			"io.kotest:kotest-property",
			"io.kotest:kotest-property-jvm",
			"com.pholser:junit-quickcheck-core",
		],
	},
	{ source: /\.php$/, manifest: /^composer\.json$/, names: ["giorgiosironi/eris"] },
	{ source: /\.cs$/, manifest: /^[^/]+\.csproj$/, names: ["fscheck", "fscheck.xunit", "fscheck.nunit", "cscheck"] },
	{ source: /\.rb$/, manifest: /^(?:Gemfile|gems\.rb|.*\.gemspec)$/, names: ["prop_check", "rantly"] },
]

// Accept only names resolved by the local build parsers.
function dependencies(manifest: SourceReaderPackageManifest): string[] {
	switch (manifest.manifestKind) {
		case "python":
			return manifest.requires.map((row) => row.packageName.toLowerCase())
		// Respect registry overrides and direct crate declarations.
		case "composer":
			return manifest.requires.map((row) => row.packageName)
		case "cargo":
			return manifest.requires
				.filter((row) => row.source === "cratesIo" && !manifest.patchedPackageNames.includes(row.packageName))
				.map((row) => row.packageName)
		// Require an unconditional project reference.
		case "dotnetBuildFile":
			return manifest.packages
				.filter((row) => row.action === "include" && row.itemKind === "packageReference" && !row.condition)
				.map((row) => row.packageName.toLowerCase())
		// Exclude conditional gems and ambiguous JVM projects.
		case "bundler":
			return manifest.requires
				.filter((row) => !row.isConditional && row.source === "rubyGems")
				.map((row) => row.gemName)
		case "mavenPom":
			return manifest.dependencies.map((row) => `${row.groupId}:${row.artifactId}`)
		// Require a literal coordinate in this project.
		case "gradleBuild":
			return manifest.dependencies.flatMap((row) =>
				row.coordinate && !row.appliesTo ? [`${row.coordinate.groupId}:${row.coordinate.artifactId}`] : [],
			)
		default:
			return []
	}
}

type Importer = Record<string, Record<string, unknown>>
function directNames(importer: Importer | undefined): string[] {
	return ["dependencies", "devDependencies", "optionalDependencies"].flatMap((group) =>
		Object.entries(importer?.[group] ?? {}).flatMap(([name, value]) => {
			// Resolve explicit npm aliases and reject local substitutes.
			const range = typeof value === "string" ? value : (value as { specifier?: string })?.specifier
			if (typeof range !== "string" || !/^[\w~^*<>=]/.test(range)) {
				return []
			}
			if (range.startsWith("npm:")) {
				return range.match(/^npm:((?:@[^/]+\/)?[^@]+)@/)?.[1] ?? []
			}
			return /[:/]/.test(range) ? [] : [name]
		}),
	)
}

// Keep each workspace's direct dependencies separate from the flattened installation.
function importers(path: string, text: string): [string, string[]][] {
	const name = posix.basename(path)
	if (name === "package.json") {
		return [[posix.dirname(path), directNames(JSON.parse(text))]]
	}
	// Restrict lock evidence to explicit importer rows.
	const rows =
		name === "bun.lock"
			? (Bun.JSONC.parse(text) as { workspaces?: Record<string, Importer> }).workspaces
			: name === "pnpm-lock.yaml"
				? parsePnpmLock(text).importers
				: JSON.parse(text).packages
	// Exclude package records and paths outside the lock root.
	return Object.entries(rows ?? {}).flatMap(([folder, entry]) => {
		if (folder.includes("node_modules") || folder.split("/").includes("..") || posix.isAbsolute(folder)) {
			return []
		}
		return [[posix.join(posix.dirname(path), folder), directNames(entry as Importer)] as [string, string[]]]
	})
}

// Stop at the nearest ownership boundary even when its manifest is unreadable.
function ancestors(path: string): string[] {
	const folders: string[] = []
	for (let folder = posix.dirname(path); folder !== "." && folder !== "/"; folder = posix.dirname(folder)) {
		folders.push(folder)
	}
	return [...folders, "."]
}

/** Isolate local dependency metadata from the selected snapshot and its quote. */
export async function securityTestForms(
	options: RecheckInspectionFindingsOptions,
	paths: string[],
): Promise<(filePath: string) => TestForm> {
	try {
		return await readTestForms(options, paths)
	} catch (error) {
		// An optional metadata failure cannot block the underlying Inspection.
		options.signal?.throwIfAborted()
		reportErrorName(error, "inspection", { read: "testForm" })
		return (path) => (path.endsWith(".go") ? "propertyBased" : "testCases")
	}
}

async function readTestForms(
	options: RecheckInspectionFindingsOptions,
	paths: string[],
): Promise<(filePath: string) => TestForm> {
	const owners = new Set(paths.filter((path) => !path.endsWith(".go")).flatMap(ancestors))

	const { files, manifests, missing } = selectMetadata(options, owners)
	const workspaceNames = new Map<string, string[]>()
	// Load only pinned metadata that the selected code did not already provide.
	if (missing.length && options.readProofMetadata) {
		// Respect exclusions in the returned subset.
		const extra = await options.readProofMetadata(missing)
		for (const path of missing) {
			const text = extra.get(path)
			if (text !== undefined) {
				files.set(path, text)
			}
		}
	}

	// Parse metadata without adding it to the snapshot.
	await indexMetadata(options, files, manifests, workspaceNames, owners)
	// Resolve Go through native fuzzing, including projects declaring pgregory.net/rapid.
	return (filePath) => {
		if (filePath.endsWith(".go")) {
			return "propertyBased"
		}
		// Restrict libraries to the language of this file.
		const language = languages.find((item) => item.source.test(filePath))
		if (!language) {
			return "testCases"
		}
		return ownerForm(filePath, language, manifests, workspaceNames)
	}
}

function ownerForm(
	filePath: string,
	language: (typeof languages)[number],
	manifests: Map<string, string[]>,
	workspaceNames: Map<string, string[]>,
): TestForm {
	for (const folder of ancestors(filePath)) {
		const isScript = language === languages[0]
		const matches = [...manifests.keys()].filter(
			(path) => posix.dirname(path) === folder && language.manifest.test(posix.basename(path)),
		)
		if (!matches.length && !(isScript && workspaceNames.has(folder))) {
			continue
		}
		// Multiple projects sharing one directory do not establish a unique owner.
		if (matches.length > 1 && !filePath.endsWith(".py") && !filePath.endsWith(".rb")) {
			return "testCases"
		}
		const names = isScript ? (workspaceNames.get(folder) ?? []) : matches.flatMap((path) => manifests.get(path) ?? [])
		return names.some((name) => language.names.includes(name)) ? "propertyBased" : "testCases"
	}
	return "testCases"
}

function selectMetadata(
	options: RecheckInspectionFindingsOptions,
	owners: Set<string>,
): { files: Map<string, string>; manifests: Map<string, string[]>; missing: string[] } {
	const files = new Map<string, string>()
	const manifests = new Map<string, string[]>()

	// Bound extra pinned metadata without ever adding it to the Inspection read.
	const missing: string[] = []
	let bytes = 0
	for (const entry of options.treeEntries) {
		const { path, size } = entry
		if (!owners.has(posix.dirname(path))) {
			continue
		}
		// Include only supported metadata.
		const name = posix.basename(path)
		if (!languages.some((language) => language.manifest.test(name)) && !packageLockfileNames.includes(name)) {
			continue
		}
		// Keep the boundary when a file exceeds the metadata budget.
		manifests.set(path, [])
		if (entry.linguistExcluded || entry.isAttributeScopeMissing || size > 4_000_000 || bytes + size > 12_000_000) {
			continue
		}
		bytes += size
		// Reuse the read where possible.
		const content = options.snapshotFiles.get(path)
		if (content !== undefined) {
			files.set(path, content)
		} else if (missing.length < 80) {
			missing.push(path)
		}
	}

	return { files, manifests, missing }
}
async function indexMetadata(
	options: RecheckInspectionFindingsOptions,
	files: Map<string, string>,
	manifests: Map<string, string[]>,
	workspaceNames: Map<string, string[]>,
	owners: Set<string>,
): Promise<void> {
	const buildFiles = new Map<string, string>()
	for (const [path, text] of files) {
		const name = posix.basename(path)
		if (name !== "package.json" && !packageLockfileNames.includes(name)) {
			buildFiles.set(path, text)
			continue
		}
		// Index direct packages separately from language build files.
		indexImporters(path, text, manifests, workspaceNames, owners)
	}
	// Reuse only the manifest output of the existing local parser.
	if (!buildFiles.size) {
		return
	}
	// Isolate unavailable parsers from the underlying inspection.
	const result = await readSourceBatch({
		files: buildFiles,
		inspectionKind: "upgrades",
		metrics: {},
		signal: options.signal,
	})
	options.signal?.throwIfAborted()
	for (const manifest of result.packageManifests ?? []) {
		manifests.set(manifest.path, dependencies(manifest))
	}
}

function indexImporters(
	path: string,
	text: string,
	manifests: Map<string, string[]>,
	workspaceNames: Map<string, string[]>,
	owners: Set<string>,
): void {
	const name = posix.basename(path)
	// Ignore malformed declarations, including lock formats without importer identities.
	try {
		for (const [folder, names] of importers(path, text)) {
			if (owners.has(folder)) {
				// A current manifest takes precedence over stale lock evidence.
				if (name === "package.json" || !manifests.has(posix.join(folder, "package.json"))) {
					workspaceNames.set(folder, names)
				}
			}
		}
	} catch {}
}

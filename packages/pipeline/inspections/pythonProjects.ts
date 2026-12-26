// Decode static declarations without importing Python or invoking a package manager.
import { posix } from "node:path"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { SourceReaderPackageManifest } from "@carlnotes/contracts/sourceReaderManifests"
import { z } from "zod"
import { parseRepositoryToml } from "./parseRepositoryToml"

export type PythonDeclaration = {
	filePath: string
	name: string
	range: string
	line: number
	marker?: string
	pythonVersionRange?: string
	group: string
	isConstraint: boolean
}
export type PythonProject = {
	declarations: PythonDeclaration[]
	pythonVersionRange?: string
	hasUnverifiedSources: boolean
	commands: string[]
}
export function distributionName(name: string): string {
	return name.toLowerCase().replace(/[-_.]+/g, "-")
}

// map import names that differ from their distribution names
const distributions = new Map([
	["PIL", "pillow"],
	["yaml", "pyyaml"],
	["sklearn", "scikit-learn"],
	["bs4", "beautifulsoup4"],
	["cv2", "opencv-python"],
	["dotenv", "python-dotenv"],
	["dateutil", "python-dateutil"],
	["jwt", "pyjwt"],
])
export function distributionForImport(name: string): string {
	return distributions.get(name) ?? distributionName(name)
}

const options = z.object({
	version: z.string().optional(),
	markers: z.string().optional(),
	python: z.string().optional(),
	source: z.string().optional(),
	path: z.string().optional(),
	git: z.string().optional(),
	url: z.string().optional(),
	index: z.string().optional(),
	file: z.string().optional(),
})
const unsupportedSourceReason = "A dependency uses a local or unsupported source."
const declarations = z.record(z.string(), z.unknown())
const projectSchema = z.object({
	project: z
		.object({
			dependencies: z.array(z.string()).optional(),
			"optional-dependencies": z.record(z.string(), z.array(z.string())).optional(),
			"requires-python": z.string().optional(),
			dynamic: z.array(z.string()).optional(),
		})
		.optional(),
	"dependency-groups": z.record(z.string(), z.array(z.unknown())).optional(),
	tool: z
		.object({
			poetry: z
				.object({
					dependencies: declarations.optional(),
					"dev-dependencies": declarations.optional(),
					group: z.record(z.string(), z.object({ dependencies: declarations.optional() })).optional(),
					source: z.unknown().optional(),
				})
				.optional(),
			uv: z
				.object({
					sources: declarations.optional(),
					index: z.unknown().optional(),
					"index-url": z.string().optional(),
					"extra-index-url": z.unknown().optional(),
					"find-links": z.unknown().optional(),
					"no-index": z.boolean().optional(),
					"dev-dependencies": z.array(z.string()).optional(),
				})
				.optional(),
			pytest: z.unknown().optional(),
		})
		.optional(),
	packages: declarations.optional(),
	"dev-packages": declarations.optional(),
	requires: z.object({ python_version: z.string().optional(), python_full_version: z.string().optional() }).optional(),
	source: z.array(z.object({ url: z.string() })).optional(),
})

// allow only options that leave the package source unchanged
const localInstallOption =
	/^(?:(?:-e|--editable)(?:=|\s+)\.\/?|--(?:prefer-binary|pre|require-hashes)|--(?:no|only)-binary(?:(?:=|\s+)(?::(?:all|none):|[\w.][\w.,-]*))?)$/

function* logicalRequirements(text: string): Generator<{ line: number; entry: string }> {
	// Preserve the first physical line when a requirement continues.
	const lines = text.split(/\r?\n/)
	for (let index = 0; index < lines.length; index++) {
		const line = index + 1
		let entry = lines[index]?.trim() ?? ""
		while (entry.endsWith("\\") && index + 1 < lines.length) {
			entry = entry.slice(0, -1) + (lines[++index]?.trim() ?? "")
		}
		// Strip trailing comments and hash options after joining continuations.
		entry = entry
			.replace(/(?:^|\s)#.*$/s, "")
			.replace(/\s--hash[= ].*$/s, "")
			.trim()
		// keep source-changing options for the project safety check
		if (entry && !localInstallOption.test(entry)) {
			yield { line, entry }
		}
	}
}

function readRequirements(
	text: string,
	include: (path: string, isConstraint: boolean) => void,
	declare: (entry: string, line: number) => void,
	unsafeSource: () => void,
): void {
	for (const { line, entry } of logicalRequirements(text)) {
		// Resolve only static local paths. Reject options that could send a name to a private index.
		const nested = /^(-r|-c|--requirement|--constraint)(?:=|\s+)?([^\s]+)$/.exec(entry)
		if (nested?.[2] && !/[:\\$]/.test(nested[2]) && !posix.isAbsolute(nested[2])) {
			include(nested[2], nested[1] === "-c" || nested[1] === "--constraint")
		} else if (entry.startsWith("-")) {
			unsafeSource()
		} else {
			// Retain the first physical line of each requirement.
			declare(entry, line)
		}
	}
}

function declareGroups(data: z.infer<typeof projectSchema>, declare: (value: string, group: string) => void): void {
	for (const item of data.project?.dependencies ?? []) {
		declare(item, "project")
	}
	// Preserve the extra that supplied this dependency.
	for (const [group, items] of Object.entries(data.project?.["optional-dependencies"] ?? {})) {
		for (const item of items) {
			declare(item, `project.optional-dependencies.${group}`)
		}
	}
	// Read development dependencies without executing sources.
	for (const [group, items] of Object.entries(data["dependency-groups"] ?? {})) {
		for (const item of items) {
			if (typeof item === "string") {
				declare(item, `dependency-groups.${group}`)
			}
		}
	}
	// Include uv development tools.
	for (const item of data.tool?.uv?.["dev-dependencies"] ?? []) {
		declare(item, "tool.uv")
	}
}

function versionOptions(item: unknown): z.infer<typeof options> {
	return typeof item === "string" ? { version: item } : options.parse(item)
}
function readTable(
	group: string,
	entries: Record<string, unknown> | undefined,
	project: PythonProject,
	declare: (value: string, group: string, line?: number, conditions?: z.infer<typeof options>) => void,
	reportUnsafe: (name: string) => void,
): void {
	for (const [name, raw] of Object.entries(entries ?? {})) {
		if (name === "python" && typeof raw === "string") {
			project.pythonVersionRange ??= raw
			continue
		}
		// Expand alternatives while keeping each environment marker.
		for (const item of Array.isArray(raw) ? raw : [raw]) {
			const value = versionOptions(item)
			if (nonRegistry(value)) {
				reportUnsafe(name)
				continue
			}
			// Bind the original spelling and environment marker.
			declare(`${name} ${value.version ?? "*"}`, group, undefined, value)
		}
	}
}
// Keep alternate indexes off the public registry.
function usesCustomIndex(data: z.infer<typeof projectSchema>): boolean {
	return !!(
		data.tool?.poetry?.source ||
		data.tool?.uv?.index ||
		// Treat legacy uv index options as project-wide source overrides.
		data.tool?.uv?.["index-url"] ||
		data.tool?.uv?.["extra-index-url"] ||
		data.tool?.uv?.["find-links"] ||
		data.tool?.uv?.["no-index"] ||
		data.source?.some((source) => !/^https:\/\/pypi\.org\/simple\/?$/.test(source.url))
	)
}

// Reject source-specific overrides even for a public name.
function nonRegistry(value: z.infer<typeof options>): boolean {
	return !!(value.git || value.path || value.url || value.source || value.index || value.file)
}

function declarationLines(manifest: SourceReaderPackageManifest | undefined): Map<string, number> {
	const facts = manifest?.manifestKind === "python" ? manifest.requires : []
	// Index both the first declaration in each group and the first spelling in the file.
	const lines = new Map<string, number>()
	for (const { packageName, group, line } of facts) {
		for (const key of [packageName, `${packageName}:${group}`]) {
			// Preserve the first physical line for repeated declarations.
			if (!lines.has(key)) {
				lines.set(key, line)
			}
		}
	}
	return lines
}

/** Read only files that belong to the selected project, including bounded local includes. */
export function readPythonProject(
	paths: string[],
	files: ReadonlyMap<string, string>,
	manifests: ReadonlyMap<string, SourceReaderPackageManifest>,
	gaps: PackageCoverageGap[],
): PythonProject {
	const replacements = new Set<string>()
	const project: PythonProject = { declarations: [], hasUnverifiedSources: false, commands: [] }
	const visited = new Set<string>()
	const gap = (filePath: string, packageCoverageReason: string): void => {
		gaps.push({ filePath, packageCoverageReason })
	}
	function readFile(filePath: string, isConstraint = false, depth = 0): void {
		// Limit recursion by path and by the purpose of the include.
		const text = files.get(filePath)
		const key = `${String(isConstraint)}:${filePath}`
		if (visited.has(key)) {
			return
		}
		// Bound local include traversal.
		if (
			text === undefined ||
			depth > 16 ||
			visited.size >= 256 ||
			// Keep includes inside the selected tree.
			filePath.startsWith("../") ||
			posix.isAbsolute(filePath)
		) {
			gap(paths[0] ?? ".", "A requirements include is unavailable or exceeds the selected project.")
			return
		}
		// Bind declarations to the reader’s original source locations.
		visited.add(key)
		const manifest = manifests.get(filePath)
		const lines = declarationLines(manifest)
		function declare(value: string, group: string, line?: number, conditions?: z.infer<typeof options>): void {
			// Keep the declared spelling for the source citation.
			const match = /^([A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?)(?:\[[^\]]+\])?\s*([^;]*)(?:;(.*))?$/.exec(
				value.trim(),
			)
			const name = match?.[1]
			const range = (match?.[2] ?? "").trim().replace(/^\((.*)\)$/, "$1")
			if (!name || name.length > 200 || /[@/:\\$]/.test(range)) {
				// Exclude duplicate declarations of the same local dependency.
				if (name) {
					replacements.add(distributionName(name))
				}
				gap(filePath, unsupportedSourceReason)
				return
			}
			// Use the first physical line for continued requirements.
			const sourceLine = line ?? lines.get(`${name}:${group}`) ?? lines.get(name)
			if (!sourceLine) {
				gap(filePath, "Couldn’t verify the dependency declaration line.")
				return
			}
			// Preserve the original spelling for the Fix Prompt.
			project.declarations.push({
				filePath,
				name,
				range,
				line: sourceLine,
				group,
				isConstraint,
				marker: conditions?.markers ?? match?.[3]?.trim(),
				pythonVersionRange: conditions?.python,
			})
		}
		if (!/^(?:pyproject\.toml|Pipfile)$/.test(posix.basename(filePath))) {
			readRequirements(
				text,
				(path, isConstraintInclude) =>
					readFile(posix.join(posix.dirname(filePath), path), isConstraint || isConstraintInclude, depth + 1),
				(entry, line) => declare(entry, "requirements", line),
				() => {
					project.hasUnverifiedSources = true
					gap(filePath, "The requirements use an unsupported source or option.")
				},
			)
			return
		}
		// Read standardized metadata and Poetry's dependency tables.
		applyProject(projectSchema.parse(parseRepositoryToml(text, files)), declare, filePath)
	}
	function applyProject(
		data: z.infer<typeof projectSchema>,
		declare: (value: string, group: string, line?: number, conditions?: z.infer<typeof options>) => void,
		filePath: string,
	): void {
		const poetry = data.tool?.poetry
		const uv = data.tool?.uv
		project.hasUnverifiedSources ||= usesCustomIndex(data)
		project.pythonVersionRange ??=
			data.project?.["requires-python"] ?? data.requires?.python_full_version ?? data.requires?.python_version
		// Use only test tooling declared by this project.
		if (data.tool?.pytest) {
			project.commands.push("pytest")
		}
		if (data.project?.dynamic?.includes("dependencies")) {
			gap(filePath, "Dynamic project dependencies could not be read statically.")
		}
		declareGroups(data, declare)
		// Preserve the original group and reject alternate sources.
		const table = (group: string, entries?: Record<string, unknown>): void =>
			readTable(group, entries, project, declare, (name) => {
				replacements.add(distributionName(name))
				gap(filePath, unsupportedSourceReason)
			})
		// Keep each declaration tied to its original table.
		table("tool.poetry.dependencies", poetry?.dependencies)
		table("tool.poetry.dev-dependencies", poetry?.["dev-dependencies"])
		for (const [name, group] of Object.entries(poetry?.group ?? {})) {
			table(`tool.poetry.group.${name}.dependencies`, group.dependencies)
		}
		table("packages", data.packages)
		table("dev-packages", data["dev-packages"])
		// Apply local replacements before considering public lookups.
		const overrides = Object.keys(uv?.sources ?? {})
		if (overrides.length) {
			gap(filePath, unsupportedSourceReason)
		}
		for (const name of overrides) {
			replacements.add(distributionName(name))
		}
	}
	// Treat a constraint include as a constraint even when selected independently.
	const constraints = new Set<string>()
	for (const path of paths) {
		for (const match of (files.get(path) ?? "").matchAll(/^[ \t]*(?:-c|--constraint)(?:[ \t]+|=)(\S+)/gm)) {
			if (match[1]) {
				constraints.add(posix.join(posix.dirname(path), match[1]))
			}
		}
	}
	// Isolate malformed declarations from neighboring projects.
	for (const path of paths) {
		try {
			readFile(path, constraints.has(path))
		} catch {
			gap(path, "Couldn’t parse Python project metadata.")
		}
	}
	// Apply local sources across files regardless of the order of declarations.
	project.declarations = project.declarations.filter((row) => !replacements.has(distributionName(row.name)))
	// Withhold public queries if an index cannot be verified.
	if (project.hasUnverifiedSources) {
		gap(paths[0] ?? ".", "The project has an unverified index. PyPI lookups were skipped.")
	}
	return project
}

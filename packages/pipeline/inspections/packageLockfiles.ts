import { posix } from "node:path"

export const packageLockfileNames = [
	"package-lock.json",
	"npm-shrinkwrap.json",
	"bun.lock",
	"pnpm-lock.yaml",
	"yarn.lock",
]

type NpmPin = { version?: string; resolved?: string; link?: boolean }
type NpmLock = { packages?: Record<string, NpmPin>; dependencies?: Record<string, NpmPin> }
type BunLock = { packages?: Record<string, string[]> }
type PnpmImporter = Partial<
	Record<"dependencies" | "devDependencies" | "optionalDependencies", Record<string, string | { version?: string }>>
>
type PnpmLock = PnpmImporter & {
	importers?: Record<string, PnpmImporter>
	packages?: Record<string, { resolution?: { tarball?: string } }>
}
type Resolution = { local?: boolean; installedPackageVersion: string | undefined; hasPublicPackageArchive: boolean }

type ResolvePackageLock = (
	packageManager: string,
	workspace: string,
	name: string,
	range: string,
	workspaceName?: string,
) => Resolution

/** Extracts a pinned release number from an exact declaration or lock entry. */
export function parseExactVersion(value: unknown): string | undefined {
	return typeof value === "string" ? value.match(/^(?:npm:)?(\d+\.\d+\.\d+)(?:\(|$)/)?.[1] : undefined
}

// A malformed lock leaves exact manifest pins usable and ranges unresolved.
function parseLock<T>(text: string | undefined, parse: (input: string) => T): T | undefined {
	try {
		return text ? parse(text) : undefined
	} catch {
		return
	}
}

// The default npm registry can be a placeholder. A mirror must name this exact package and version.
function hasPublicTarball(name: string, version: string | undefined, resolved: unknown): boolean {
	if (!version || typeof resolved !== "string") {
		return false
	}
	// Yarn Classic appends the archive's checksum to the download URL.
	const filename = [name.split("/").at(-1), version].join("-").concat(".tgz")
	const tarball = ["https://registry.yarnpkg.com", name, "-", filename].join("/")
	return resolved.replace(/#[a-f0-9]{40}$/i, "") === tarball
}

function yarnVersions(text: string): Map<string, Resolution> {
	// Yarn can map several selectors to a single installed version.
	const packageMetadataByVersion = new Map<string, Resolution>()
	for (const block of text.split(/\n(?=\S)/)) {
		const installedPackageVersion = parseExactVersion(block.match(/\n\s+version:?\s+"?([^\s"]+)/)?.[1])
		const local = /\n\s+resolution:\s*"?[^\s"]+@(?:workspace|link|portal|file):/.test(block)
		if (!local && !installedPackageVersion) {
			continue
		}
		const header = block.slice(0, block.indexOf("\n")).replaceAll('"', "").replace(/:$/, "")
		const resolved = block.match(/\n\s+resolved\s+"?([^\s"]+)/)?.[1]
		for (const key of header.split(", ")) {
			const name = key.slice(0, key.indexOf("@", 1))
			packageMetadataByVersion.set(key, {
				installedPackageVersion,
				local,
				hasPublicPackageArchive: !local && hasPublicTarball(name, installedPackageVersion, resolved),
			})
		}
	}
	return packageMetadataByVersion
}

/** Parses a snapshot’s locks once and returns a resolver for its workspaces. */
export function readPackageLockfiles(files: Map<string, string>): { resolve: ResolvePackageLock; incomplete: boolean } {
	// Parse each file once, even when hundreds of declarations share the same lock.
	const npmLock = parseLock<NpmLock>(files.get("npm-shrinkwrap.json") ?? files.get("package-lock.json"), JSON.parse)
	// npm v1 lists root pins by name. Later versions record their full installation paths.
	const npm =
		npmLock?.packages ??
		(npmLock?.dependencies &&
			Object.fromEntries(
				Object.entries(npmLock.dependencies).map(([name, pin]) => [posix.join("node_modules", name), pin]),
			))
	const bun = parseLock<BunLock>(files.get("bun.lock"), (text) => Bun.JSONC.parse(text) as BunLock)?.packages
	const pnpm = parseLock<PnpmLock>(files.get("pnpm-lock.yaml"), (text) => {
		// In a multi-document lock, the project importers belong to the last document.
		const documents = Bun.YAML.parse(text)
		const lock = (Array.isArray(documents) ? documents.at(-1) : documents) as PnpmLock
		// A dedicated pnpm lock stores its root importer directly on the document.
		if (!lock.importers && (lock.dependencies || lock.devDependencies || lock.optionalDependencies)) {
			return { ...lock, importers: { ".": lock } }
		}
		return lock
	})
	const yarn = yarnVersions(files.get("yarn.lock") ?? "")

	// A failed read is different from a repository without a lockfile.
	const incomplete =
		((files.has("npm-shrinkwrap.json") || files.has("package-lock.json")) && !npm) ||
		(files.has("bun.lock") && !bun) ||
		(files.has("pnpm-lock.yaml") && !pnpm?.importers) ||
		(files.has("yarn.lock") && !yarn.size)
	const resolve: ResolvePackageLock = (packageManager, workspace, name, range, workspaceName) => {
		// Use only the lock belonging to the workspace's package manager.
		if (packageManager === "npm") {
			return npmVersion(npm, workspace, name, range)
		}
		if (packageManager === "bun") {
			return bunVersion(bun, workspace === "." ? undefined : workspaceName, name, range)
		} else if (packageManager === "pnpm") {
			return pnpmVersion(pnpm, workspace, name, range)
		} else if (packageManager === "yarn") {
			const pin = yarn.get(`${name}@${range}`) ?? yarn.get(`${name}@npm:${range}`)
			if (pin) {
				return pin
			}
		}
		return { installedPackageVersion: parseExactVersion(range), hasPublicPackageArchive: false }
	}
	return { resolve, incomplete }
}

function pnpmVersion(lock: PnpmLock | undefined, workspace: string, name: string, range: string): Resolution {
	// A workspace link is conclusive even when its declaration is an exact version.
	for (const group of ["optionalDependencies", "dependencies", "devDependencies"] as const) {
		const entry = lock?.importers?.[workspace]?.[group]?.[name]
		const pin = typeof entry === "string" ? entry : entry?.version
		if (typeof pin === "string") {
			// Peer suffixes belong to the importer, while the package record holds the archive URL.
			const installedPackageVersion = parseExactVersion(pin)
			const tarball = lock?.packages?.[name.concat("@", installedPackageVersion ?? "")]?.resolution?.tarball
			return {
				local: /^(link|workspace|file):/.test(pin),
				installedPackageVersion,
				hasPublicPackageArchive: hasPublicTarball(name, installedPackageVersion, tarball),
			}
		}
	}
	// Only undeclared peers can inherit a root pin. A direct dependency needs its own importer.
	if (workspace !== "." && !range) {
		return pnpmVersion(lock, ".", name, "")
	}
	return { installedPackageVersion: parseExactVersion(range), hasPublicPackageArchive: false }
}

function npmVersion(packages: NpmLock["packages"], workspace: string, name: string, range: string): Resolution {
	// Follow Node resolution from the declaring package up through each enclosing workspace.
	let directory = workspace
	let installed = packages?.[posix.join(directory, "node_modules", name)]
	while (!installed && directory !== posix.dirname(directory)) {
		directory = posix.dirname(directory)
		installed = packages?.[posix.join(directory, "node_modules", name)]
	}
	if (installed?.link) {
		return { local: true, installedPackageVersion: undefined, hasPublicPackageArchive: false }
	}
	const installedPackageVersion = parseExactVersion(installed?.version)
	return {
		installedPackageVersion: installed ? installedPackageVersion : parseExactVersion(range),
		hasPublicPackageArchive: hasPublicTarball(name, installedPackageVersion, installed?.resolved),
	}
}

function bunVersion(
	packages: BunLock["packages"],
	workspaceName: string | undefined,
	name: string,
	range: string,
): Resolution {
	// Bun scopes an override by the package name from the workspace manifest.
	const nested = workspaceName ? packages?.[`${workspaceName}/${name}`] : undefined
	const entry = nested ?? packages?.[name]
	const key = entry?.[0]
	const pin = typeof key === "string" && key.startsWith(`${name}@`) ? key.slice(name.length + 1) : undefined
	const installedPackageVersion = parseExactVersion(key === undefined ? range : pin)
	return {
		local: !!pin && /^(workspace|link|file):/.test(pin),
		installedPackageVersion,
		hasPublicPackageArchive: hasPublicTarball(name, installedPackageVersion, entry?.[1]),
	}
}

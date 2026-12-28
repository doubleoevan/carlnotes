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
// describe importer and workspace pins
type PnpmImporter = Partial<
	Record<"dependencies" | "devDependencies" | "optionalDependencies", Record<string, string | { version?: string }>>
>
type PnpmLock = PnpmImporter & {
	importers?: Record<string, PnpmImporter>
	packages?: Record<string, { resolution?: { tarball?: string } }>
}
// record the resolved version and its origin
type PackageResolution = {
	peers?: Record<string, string>
	local?: boolean
	installedPackageVersion: string | undefined
	hasPublicPackageArchive: boolean
}

type ResolvePackageLock = (
	packageManager: string,
	workspace: string,
	name: string,
	range: string,
	workspaceName?: string,
) => PackageResolution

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
function hasPublicTarball(name: string, packageVersion: string | undefined, resolved: unknown): boolean {
	if (!packageVersion || typeof resolved !== "string") {
		return false
	}
	// Yarn Classic appends the archive's checksum to the download URL.
	const filename = [name.split("/").at(-1), packageVersion].join("-").concat(".tgz")
	const tarball = ["https://registry.yarnpkg.com", name, "-", filename].join("/")
	return resolved.replace(/#[a-f0-9]{40}$/i, "") === tarball
}

function yarnVersions(text: string): Map<string, PackageResolution> {
	// Yarn can map several selectors to a single installed version.
	const packageMetadataByVersion = new Map<string, PackageResolution>()
	for (const block of text.split(/\n(?=\S)/)) {
		// A prerelease is a readable lock entry even though it cannot supply a stable version.
		const lockedPackageVersion = block.match(/\n[ \t]+version:?[ \t]+"?([^\s"]+)/)?.[1]
		const installedPackageVersion = parseExactVersion(lockedPackageVersion)
		const local = /\n[ \t]+resolution:[ \t]*"?[^\s"]+@(?:workspace|link|portal|file):/.test(block)
		// skip unresolved registry entries
		if (!local && !lockedPackageVersion) {
			continue
		}
		// read the selectors and resolved archive
		const header = block.slice(0, block.indexOf("\n")).replaceAll('"', "").replace(/:$/, "")
		const resolved = block.match(/\n[ \t]+resolved[ \t]+"?([^\s"]+)/)?.[1]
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
export function readPackageLockfiles(files: Map<string, string>): {
	resolve: ResolvePackageLock
	unreadableLockfileNames: string[]
} {
	// Parse each file once, even when hundreds of declarations share the same lock.
	const npmLockName = files.has("npm-shrinkwrap.json") ? "npm-shrinkwrap.json" : "package-lock.json"
	const npmLock = parseLock<NpmLock>(files.get(npmLockName), JSON.parse)
	// npm v1 lists root pins by name. Later versions record their full installation paths.
	const npm =
		npmLock?.packages ??
		(npmLock?.dependencies &&
			Object.fromEntries(
				Object.entries(npmLock.dependencies).map(([name, pin]) => [posix.join("node_modules", name), pin]),
			))
	const bun = parseLock<BunLock>(files.get("bun.lock"), (text) => Bun.JSONC.parse(text) as BunLock)?.packages
	const pnpm = parseLock<PnpmLock>(files.get("pnpm-lock.yaml"), parsePnpmLock)
	const yarn = yarnVersions(files.get("yarn.lock") ?? "")

	// A failed read is different from a repository without a lockfile.
	const unreadableLockfileNames = packageLockfileNames.filter((name) => {
		if (!files.has(name)) {
			return false
		}
		// check bun and pnpm parsing
		if (name === "bun.lock") {
			return !bun
		}
		if (name === "pnpm-lock.yaml") {
			return !pnpm?.importers
		}
		// check yarn and npm parsing
		if (name === "yarn.lock") {
			return !yarn.size
		}
		return name === npmLockName && !npm
	})
	// resolve the installed package
	const resolve: ResolvePackageLock = (packageManager, workspace, name, range, workspaceName) => {
		// Use only the lock belonging to the workspace's package manager.
		if (packageManager === "npm") {
			return npmVersion(npm, workspace, name, range)
		}
		// resolve bun and pnpm lock entries
		if (packageManager === "bun") {
			return bunVersion(bun, workspace === "." ? undefined : workspaceName, name, range)
		} else if (packageManager === "pnpm") {
			return pnpmVersion(pnpm, workspace, name, range)
		} else if (packageManager === "yarn") {
			// find the matching yarn pin
			const pin = yarn.get(`${name}@${range}`) ?? yarn.get(`${name}@npm:${range}`)
			if (pin) {
				return pin
			}
		}
		// fall back to an exact version from the declared range
		return { installedPackageVersion: parseExactVersion(range), hasPublicPackageArchive: false }
	}
	return { resolve, unreadableLockfileNames }
}

// Only top-level suffixes describe this installer's peers. A peer may have its own peers.
function parsePnpmPeerVersions(versionSpec: string): Record<string, string> {
	const peerVersions: Record<string, string> = {}
	let peerDepth = 0
	for (const [token, peerName, peerVersion] of versionSpec.matchAll(
		/\((?:((?:@[\w.-]+\/)?[\w.-]+)@(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?=[()]))?|\)/g,
	)) {
		// leave a nested peer group
		if (token === ")") {
			peerDepth--
			continue
		}
		// save only the direct peer version
		if (peerDepth === 0 && peerName && peerVersion) {
			peerVersions[peerName] = peerVersion
		}
		peerDepth++
	}
	return peerVersions
}

function pnpmVersion(lock: PnpmLock | undefined, workspace: string, name: string, range: string): PackageResolution {
	// A workspace link is conclusive even when its declaration is an exact version.
	for (const group of ["optionalDependencies", "dependencies", "devDependencies"] as const) {
		const entry = lock?.importers?.[workspace]?.[group]?.[name]
		const pin = typeof entry === "string" ? entry : entry?.version
		if (typeof pin !== "string") {
			continue
		}
		// Peer suffixes belong to the importer, while the package record holds the archive URL.
		const aliasTarget = range.match(/^npm:(.+)@[^@]+$/)?.[1]
		if (aliasTarget && !pin.startsWith(`${aliasTarget}@`)) {
			return { installedPackageVersion: undefined, hasPublicPackageArchive: false }
		}
		// resolve the registry name and version
		const registryPackageName = aliasTarget ?? name
		const versionSpec = aliasTarget ? pin.slice(aliasTarget.length + 1) : pin
		const installedPackageVersion = versionSpec.match(/^(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:\(|$)/)?.[1]
		// look up its archive
		const tarball =
			lock?.packages?.[registryPackageName.concat("@", installedPackageVersion ?? "")]?.resolution?.tarball
		return {
			peers: parsePnpmPeerVersions(versionSpec),
			local: /^(link|workspace|file):/.test(pin),
			installedPackageVersion,
			hasPublicPackageArchive: hasPublicTarball(registryPackageName, installedPackageVersion, tarball),
		}
	}
	// Only undeclared peers can inherit a root pin. A direct dependency needs its own importer.
	if (workspace !== "." && !range) {
		return pnpmVersion(lock, ".", name, "")
	}
	return { installedPackageVersion: parseExactVersion(range), hasPublicPackageArchive: false }
}

function npmVersion(packages: NpmLock["packages"], workspace: string, name: string, range: string): PackageResolution {
	// Follow Node resolution from the declaring package up through each enclosing workspace.
	let directory = workspace
	let installed = packages?.[posix.join(directory, "node_modules", name)]
	// walk up to a shared installation
	while (!installed && directory !== posix.dirname(directory)) {
		directory = posix.dirname(directory)
		installed = packages?.[posix.join(directory, "node_modules", name)]
	}
	// recognize local links
	if (installed?.link) {
		return { local: true, installedPackageVersion: undefined, hasPublicPackageArchive: false }
	}
	// read the installed version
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
): PackageResolution {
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

/** Normalize both monorepo and dedicated locks to explicit importers. */
export function parsePnpmLock(text: string): PnpmLock {
	// In a multi-document lock, the project importers belong to the last document.
	const documents = Bun.YAML.parse(text)
	const lock = (Array.isArray(documents) ? documents.at(-1) : documents) as PnpmLock
	// A dedicated pnpm lock stores its root importer directly on the document.
	if (!lock.importers && (lock.dependencies || lock.devDependencies || lock.optionalDependencies)) {
		return { ...lock, importers: { ".": lock } }
	}
	return lock
}

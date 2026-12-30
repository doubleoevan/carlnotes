import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { PackageUsage } from "./packageCallSites"
import type { PackageChangeRead } from "./packageChangeFinder"
import type { PackageDependency } from "./packageDependencies"
import type { PodSourceReader } from "./podSource"
import { bindSwiftCalls, swiftModules } from "./swiftCalls"
import { publicPods } from "./swiftRegistry"

// Bind a pod to an explicit module or a single independently verified module in its public repository.
export async function bindPodImports(
	usage: PackageUsage,
	dependencies: PackageDependency[],
	read: PackageChangeRead,
	gaps: PackageCoverageGap[],
	signal: AbortSignal | undefined,
	readSource: PodSourceReader,
) {
	const pods = dependencies.filter((row) => row.ecosystem === "cocoapods")
	if (!pods.length) {
		return
	}
	const modules = new Map<PackageDependency, readonly string[]>()
	// Resolve only independently public dependencies.
	for (const pod of pods) {
		const { packageName, installedPackageVersion: packageVersion } = pod
		const allowed = () =>
			!read.isPrivate || publicPods.hasVersion({ packageName, packageVersion, lockedHash: "podspec" })
		if (!allowed() || read.loadPodEvidence) {
			continue
		}
		// Recheck independent proof at the request boundary on every attempt.
		const source = await readSource(packageName, packageVersion, allowed, signal).catch(() => undefined)
		signal?.throwIfAborted()
		if (!source) {
			gaps.push({
				filePath: pod.declarationPath,
				packageCoverageReason: "Could not verify a public podspec for this release.",
			})
			continue
		}
		// Prefer the module declared by this podspec.
		const names = source.module
			? [source.module]
			: swiftModules(source.repository)?.filter((name) => !name.startsWith("."))
		if (names?.length === 1) {
			modules.set(pod, names)
		}
	}
	// Resolve ownership once across the two package managers.
	bindSwiftCalls(
		usage,
		dependencies.filter((row) => row.ecosystem === "swift" || row.ecosystem === "cocoapods"),
		gaps,
		modules,
	)
}

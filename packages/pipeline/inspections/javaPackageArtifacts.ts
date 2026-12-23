// map a Java or Kotlin package to the Maven artifacts whose published jar holds it. each library of the data file names
// the public sources that show which artifact holds which package
import packageLibraries from "./javaPackageArtifacts.json"

// the artifacts that hold a package, and whether they hold every package below it too
type PackageOwners = { artifactNames: string[]; hasPackagesBelow: boolean }

// a package of the data file that ends with .* stands for itself and every package below it
const ownersByPackage = new Map<string, PackageOwners>(
	packageLibraries.flatMap(({ packageOwners }) =>
		packageOwners.flatMap(({ artifactNames, packages: javaPackages }) =>
			javaPackages.map((packagePattern): [string, PackageOwners] => [
				packagePattern.replace(/\.\*$/, ""),
				{ artifactNames, hasPackagesBelow: packagePattern.endsWith(".*") },
			]),
		),
	),
)
const reviewedArtifactNames = new Set([...ownersByPackage.values()].flatMap(({ artifactNames }) => artifactNames))

/**
 * Lists the artifacts that can hold a class or a function, by its full name. A name outside the table gives none.
 */
export function listPackageArtifacts(qualifiedName: string): string[] {
	const nameParts = qualifiedName.split(".")
	for (let partCount = nameParts.length - 1; partCount > 0; partCount--) {
		// the longest package of the table decides
		const packageOwners = ownersByPackage.get(nameParts.slice(0, partCount).join("."))
		if (!packageOwners) {
			continue
		}

		// a lower-case part that is not the last one names a package below, which another artifact can hold
		const isPackageMember = partCount === nameParts.length - 1 || /^[A-Z]/.test(nameParts[partCount] ?? "")
		return packageOwners.hasPackagesBelow || isPackageMember ? packageOwners.artifactNames : []
	}
	return []
}

/**
 * Checks whether the table lists packages of an artifact, so a use of the artifact can be found.
 */
export function isReviewedArtifact(packageName: string): boolean {
	return reviewedArtifactNames.has(packageName)
}

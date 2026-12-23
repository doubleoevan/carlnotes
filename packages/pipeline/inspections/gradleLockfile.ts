// read the versions that a gradle.lockfile holds for the classpaths of a project

/** The version that a lock confirms, or why two variants of the project leave it unknown. */
export type LockedVersion = { packageVersion: string } | { packageCoverageReason: string }

// each package's version on each classpath. a group:artifact leads to a map from the classpath to the version
type GradleLock = Map<string, Map<string, string>>

/**
 * Reads the lock of one project. A line holds a coordinate and the configurations that resolve to it.
 */
export function readGradleLock(lockText = ""): GradleLock {
	const gradleLock: GradleLock = new Map()
	for (const lockLine of lockText.split("\n")) {
		// a text of more than 256 characters is no version
		const [, packageName, packageVersion, configurationList] =
			lockLine.trim().match(/^([^#:=\s]+:[^:=\s]+):([^:=\s]{1,256})=(.*)$/) ?? []
		if (!packageName || !packageVersion) {
			continue
		}

		// one package can have a line for each of its versions. a lock edited by hand can have a space after a comma
		const versionsByConfiguration = gradleLock.getOrInsertComputed(packageName, () => new Map())
		for (const configurationName of configurationList?.split(/,\s*/) ?? []) {
			versionsByConfiguration.set(configurationName, packageVersion)
		}
	}
	return gradleLock
}

/**
 * Finds a package's version on the runtime classpath, else the compile classpath, else the Android variants' ones.
 */
export function findLockedVersion(gradleLock: GradleLock, packageName: string): LockedVersion | undefined {
	const versionsByConfiguration = gradleLock.get(packageName)
	const packageVersion =
		versionsByConfiguration?.get("runtimeClasspath") ?? versionsByConfiguration?.get("compileClasspath")
	if (packageVersion) {
		return { packageVersion }
	}

	// a test classpath says nothing about what ships
	const variantVersions = new Set(
		[...(versionsByConfiguration ?? [])]
			.filter(
				([configurationName]) =>
					/(?:Runtime|Compile)Classpath$/.test(configurationName) && !/^test|Test/.test(configurationName),
			)
			.map(([, variantVersion]) => variantVersion),
	)

	// two variants that disagree leave the version unknown
	const [variantVersion] = variantVersions
	if (!variantVersion) {
		return undefined
	}
	return variantVersions.size === 1
		? { packageVersion: variantVersion }
		: { packageCoverageReason: "The lockfile holds different versions of this package for different variants." }
}

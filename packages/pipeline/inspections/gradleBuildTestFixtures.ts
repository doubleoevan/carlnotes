// read a Gradle build that a test writes as lists of lines, and the names that the Gradle tests share
import { readGradleDependencies } from "./gradleDependencies"
import type { JvmDependencies } from "./jvmDependencyRows"
import { createMavenCentralReader } from "./mavenCentralReader"
import { readTestSource } from "./sourceReadTestFixtures"

export const JACKSON = "com.fasterxml.jackson.core:jackson-databind"
export const GUAVA = "com.google.guava:guava"
export const INEXACT_VERSION = "The build files don’t name one exact version of this package."

// the lines of a version catalog
export const CATALOG_LINES = [
	"[versions]",
	'jackson = "2.19.0"',
	'spring-boot = "3.5.0"',
	"[libraries]",
	'jackson-databind = { module = "com.fasterxml.jackson.core:jackson-databind", version.ref = "jackson" }',
	'guava = "com.google.guava:guava:33.4.0-jre"',
	'commons-io = { group = "commons-io", name = "commons-io", version = "2.19.0" }',
	"[bundles]",
	'utilities = ["guava", "commons-io"]',
	"[plugins]",
	'spring-boot = { id = "org.springframework.boot", version.ref = "spring-boot" }',
	'spring-dependencies = { id = "io.spring.dependency-management", version = "1.1.7" }',
]

/**
 * Reads build files that are written as lists of lines, so the first line of a file is line 1.
 */
export async function readGradleBuild(
	linesByPath: Record<string, string[]>,
	{ isRepositoryPublic = true } = {},
): Promise<JvmDependencies> {
	const files = new Map(Object.entries(linesByPath).map(([path, fileLines]) => [path, fileLines.join("\n")]))
	return readGradleDependencies({
		files,
		packageManifests: readTestSource(files, "upgrades").packageManifests,
		mavenCentralReader: createMavenCentralReader({ isRepositoryPublic }),
	})
}

/**
 * Names each package's version with the line that decides it. A declared version has a question mark.
 */
export function toVersionLines({ dependencies }: Pick<JvmDependencies, "dependencies">): Record<string, string> {
	return Object.fromEntries(
		[...dependencies.values()].map((dependency) => {
			const { workspace, packageName, installedPackageVersion, isDeclaredPackageVersion } = dependency
			const versionText = `${installedPackageVersion}${isDeclaredPackageVersion ? "?" : ""}`
			return [
				`${workspace} ${packageName}`,
				`${versionText} at ${dependency.declarationPath}:${dependency.declarationLine}`,
			]
		}),
	)
}

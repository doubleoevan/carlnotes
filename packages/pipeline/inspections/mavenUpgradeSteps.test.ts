import { expect, test } from "bun:test"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { toMavenUpgradeSteps } from "./mavenUpgradeSteps"
import type { PackageDependency } from "./packageDependencies"

// a Maven module whose version and Java release are both known
const dependency: PackageDependency = {
	ecosystem: "maven",
	packageName: "com.fasterxml.jackson.core:jackson-databind",
	installedPackageVersion: "2.19.0",
	workspace: "api",
	packageCallSites: [],
	declarationPath: "api/pom.xml",
	declarationLine: 14,
	javaRelease: 17,
	readRequiredJavaRelease: () => 8,
	buildRootFolder: ".",
	node: null,
	packageManager: "maven",
	workspaceCheckCommands: ["./mvnw -q verify"],
	peers: {},
	hasPublicPackageArchive: true,
}

function toSteps(
	dependencyFields: Partial<PackageDependency> = {},
	packageChangeFields: Partial<InspectionPackageChange> = {},
): string {
	const packageChange = { targetPackageVersion: "2.23.1", ...packageChangeFields } as InspectionPackageChange
	return toMavenUpgradeSteps(packageChange, { ...dependency, ...dependencyFields })
}

test("the first step names the declaration, or both ways past the parent or the BOM that decides the version", () => {
	const checkStep = "In the repository root, run `./mvnw -q verify`."
	expect(toSteps()).toBe(`Set 2.23.1 in the declaration at \`api/pom.xml:14\`, which decides the version. ${checkStep}`)
	expect(toSteps({}, { targetPackageVersion: undefined })).toBe(
		`The declaration at \`api/pom.xml:14\` decides the version. ${checkStep}`,
	)

	// a property of the parent sets the version too
	const parentManager = {
		managerKind: "parent",
		packageName: "org.acme:starter-parent",
		packageVersion: "3.5.0",
	} as const
	const parentStep = "The parent org.acme:starter-parent 3.5.0 at `api/pom.xml:14` decides the version."
	expect(toSteps({ versionManager: { ...parentManager, versionPropertyName: "jackson-bom.version" } })).toBe(
		`${parentStep} Raise the parent to a version that includes 2.23.1, or set the \`jackson-bom.version\` property. ${checkStep}`,
	)
	expect(toSteps({ versionManager: parentManager }, { targetPackageVersion: undefined })).toBe(
		`${parentStep} ${checkStep}`,
	)

	// a dependency can name its own version beside a BOM
	expect(
		toSteps({ versionManager: { managerKind: "bom", packageName: "org.acme:jackson-bom", packageVersion: "2.19.0" } }),
	).toBe(
		`The BOM org.acme:jackson-bom 2.19.0 at \`api/pom.xml:14\` decides the version. Raise the BOM to a version that includes 2.23.1, or declare 2.23.1 on the dependency. ${checkStep}`,
	)
})

test("a declared version names the command that shows what Gradle resolves, and only a locked project refreshes a lock", () => {
	const gradleProject = {
		workspace: "services/worker",
		buildRootFolder: "services",
		packageManager: "gradle",
		declarationPath: "services/worker/build.gradle.kts",
		workspaceCheckCommands: ["./gradlew build"],
	}
	const declaredSteps = toSteps({ ...gradleProject, isDeclaredPackageVersion: true })
	expect(declaredSteps).toEndWith(
		"In `services`, run `./gradlew build`. 2.19.0 is the declared version and no gradle.lockfile confirms it. In `services/worker`, `../gradlew dependencyInsight --dependency jackson-databind` shows what Gradle resolves. An Android module also needs `--configuration releaseRuntimeClasspath`.",
	)
	expect(declaredSteps).not.toContain("--write-locks")

	// the lock of a project refreshes from the project's own folder
	const lockedSteps = toSteps({ ...gradleProject, hasGradleLock: true })
	expect(lockedSteps).toEndWith(
		"In `services/worker`, run `../gradlew dependencies --write-locks` to refresh the gradle.lockfile. In `services`, run `./gradlew build`.",
	)

	// a build with no wrapper runs the installed Gradle from every folder
	const withoutWrapper = { ...gradleProject, workspaceCheckCommands: ["gradle build"], isDeclaredPackageVersion: true }
	expect(toSteps(withoutWrapper)).toContain("`gradle dependencyInsight --dependency jackson-databind`")
})

test("the steps say which side of the Java requirement is unknown and nothing if both are known", () => {
	expect(toSteps()).not.toContain("Java")
	const readRequiredJavaRelease = (): undefined => undefined
	expect(toSteps({ readRequiredJavaRelease })).toEndWith(
		" The Java requirement of 2.23.1 is unknown. Confirm that it runs on Java 17.",
	)
	expect(toSteps({ readRequiredJavaRelease, javaRelease: undefined })).toEndWith(
		" The Java requirement of 2.23.1 is unknown. This build sets no Java release.",
	)
	expect(toSteps({ javaRelease: undefined })).toEndWith(
		" 2.23.1 needs Java 8 or later, and this build sets no Java release.",
	)

	// a replacement has its own requirement, and a deprecation names no release
	expect(toSteps({ javaRelease: undefined }, { replacementPackageVersion: "26.10.0" })).toContain(
		"26.10.0 needs Java 8",
	)
	expect(toSteps({ javaRelease: undefined }, { targetPackageVersion: undefined })).not.toContain("Java")
})

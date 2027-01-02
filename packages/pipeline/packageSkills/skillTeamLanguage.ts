// finds the language that a package is made for. the language decides the Team of the package's Skill
// most registries serve one language. npm serves three and Maven Central two, so the package's metadata decides there
import type { SkillTeamLanguage } from "@carlnotes/contracts/enums"
import { npmPackageName, type SkillRegistry, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { z } from "zod"
import { readRequiredArtifactIds, toMavenCoordinate } from "../inspections/mavenRegistry"
import { toNpmPackageUrl } from "../inspections/npmRegistry"
import { readRegistryDocument } from "../inspections/packageRegistryFetch"

// the language of each registry that serves one language
const REGISTRY_LANGUAGES: Record<Exclude<SkillRegistry, "npm" | "maven">, SkillTeamLanguage> = {
	pypi: "python",
	go: "go",
	cargo: "rust",
	nuget: "csharp",
	composer: "php",
	rubygems: "ruby",
	swift: "swift",
}

// the frameworks that an npm package can need. a package that needs two of them is made for neither
const NPM_FRAMEWORKS = ["vue", "svelte", "react", "preact", "solid-js", "@angular/core"]

// one version's manifest is small. the document of all versions can take 40 MB
const MAX_NPM_MANIFEST_BYTES = 2_000_000

const npmManifest = z.object({
	dependencies: z.record(z.string(), z.string()).default({}),
	peerDependencies: z.record(z.string(), z.string()).default({}),
	peerDependenciesMeta: z.record(z.string(), z.object({ optional: z.boolean().optional() })).default({}),
})

type ReadSkillTeamLanguageOptions = { packageKey: string; packageVersion: string; signal?: AbortSignal }

/**
 * Returns the language that a version of a package is made for.
 */
export async function readSkillTeamLanguage({
	packageKey,
	packageVersion,
	signal,
}: ReadSkillTeamLanguageOptions): Promise<SkillTeamLanguage> {
	const { registry, name: packageName } = skillPackageFromKey(packageKey)
	switch (registry) {
		// two registries need a look at the package. every other registry says the language by itself
		case "npm":
			return readNpmPackageLanguage({ packageName, packageVersion, signal })
		case "maven":
			return readMavenPackageLanguage({ packageName, packageVersion, signal })
		default:
			return REGISTRY_LANGUAGES[registry]
	}
}

type ReadPackageLanguageOptions = { packageName: string; packageVersion: string; signal?: AbortSignal }

// return Vue or Svelte if the package needs only that framework, or if its name has the word vue or svelte
async function readNpmPackageLanguage({
	packageName,
	packageVersion,
	signal,
}: ReadPackageLanguageOptions): Promise<SkillTeamLanguage> {
	const { dependencies, peerDependencies, peerDependenciesMeta } = await readRegistryDocument({
		documentUrl: `${toNpmPackageUrl(npmPackageName.parse(packageName))}/${encodeURIComponent(packageVersion)}`,
		maxBytes: MAX_NPM_MANIFEST_BYTES,
		signal,
		parseDocument: (documentText) => npmManifest.parse(JSON.parse(documentText)),
	})
	// a package works without its optional peers
	const neededFrameworks = NPM_FRAMEWORKS.filter(
		(frameworkName) =>
			frameworkName in dependencies ||
			(frameworkName in peerDependencies && !peerDependenciesMeta[frameworkName]?.optional),
	)
	// the word in the name decides for a package such as vue itself, which needs no framework
	const packageNameWords = packageName.split(/[^a-z0-9]+/)
	const packageFramework = (["vue", "svelte"] as const).find(
		(possibleFramework) =>
			neededFrameworks.join() === possibleFramework || packageNameWords.includes(possibleFramework),
	)
	return packageFramework ?? "typescript"
}

// a package is made for Kotlin if its coordinate says so or if it needs Kotlin's coroutines
async function readMavenPackageLanguage({
	packageName,
	packageVersion,
	signal,
}: ReadPackageLanguageOptions): Promise<SkillTeamLanguage> {
	if (/(?:^|[^a-z])(?:kotlinx?|ktx)(?:$|[^a-z])/.test(packageName.toLowerCase())) {
		return "kotlin"
	}
	const mavenCoordinate = toMavenCoordinate({ packageName, packageVersion })
	const requiredArtifactIds = await readRequiredArtifactIds(mavenCoordinate, signal)
	return requiredArtifactIds.some((artifactId) => artifactId.startsWith("kotlinx-coroutines")) ? "kotlin" : "java"
}

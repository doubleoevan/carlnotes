import { z } from "zod"
import { inspectionKinds } from "./enums"
import { packageEcosystems } from "./inspectionPackageChanges"
import { swiftRepository } from "./swiftPackage"

export const skillRegistryIds = packageEcosystems.filter((registry) => registry !== "cocoapods")

// Accept one literal npm identity with an optional scope.
export const npmPackageName = z
	.string()
	.trim()
	.max(214)
	.regex(
		/^(?:@[a-z0-9][a-z0-9._-]*\/[a-z0-9_-]|[a-z0-9])[a-z0-9._-]*$/,
		"Enter the npm package name without a version.",
	)
export const skillLanguages = {
	npm: "JavaScript / TypeScript",
	pypi: "Python",
	go: "Go",
	cargo: "Rust",
	maven: "Java / Kotlin",
	nuget: "C#",
	composer: "PHP",
	rubygems: "Ruby",
	swift: "Swift",
} as const
export type SkillRegistry = keyof typeof skillLanguages
export type SkillEvidence = {
	registry?: SkillRegistry
	name: string
	url: string
	text: string
	version: string
	versions: string[]
	// the peer packages of an npm package. a check can name one of these packages
	peerPackages?: string[]
}
const skillRegistry = z.enum(skillRegistryIds)
const packageNamePatterns: Record<Exclude<SkillRegistry, "npm" | "swift">, RegExp> = {
	pypi: /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/,
	go: /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[a-zA-Z0-9][\w.-]*)+$/,
	cargo: /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/,
	maven: /^[\w-]+(?:\.[\w-]+)*:[\w][\w.-]*$/,
	nuget: /^[A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*$/,
	composer: /^[a-z0-9]+(?:[_.-][a-z0-9]+)*\/[a-z0-9]+(?:[_.-][a-z0-9]+)*$/,
	rubygems: /^[A-Za-z0-9][A-Za-z0-9_.-]*$/,
}
function hasValidPackageNameLength(registry: SkillRegistry, name: string) {
	switch (registry) {
		case "nuget":
			return name.length <= 100
		// Match the bounds in the Python and Composer readers.
		case "composer":
		case "pypi":
			return name.length <= 200
		default:
			return true
	}
}

// Validate the exact syntax of the selected ecosystem.
const registryPackageName = z.string().trim().min(1).max(240)
export const packageSkill = z.strictObject({ registry: skillRegistry, name: registryPackageName }).refine(
	// Reject versions and paths outside this registry.
	({ registry, name }) =>
		registry === "swift"
			? !!swiftRepository(name)
			: registry === "npm"
				? npmPackageName.safeParse(name).success
				: hasValidPackageNameLength(registry, name) &&
					packageNamePatterns[registry].test(name) &&
					!name.includes("..") &&
					!/(?:^|\/)v(?:0|1|0\d+)$/.test(registry === "go" ? name : ""),
	"Enter the package name for this registry, without a version.",
)
export type PackageSkill = z.infer<typeof packageSkill>

/**
 * Normalizes aliases only when the registry treats them as the same package.
 */
export function canonicalSkillPackage({ registry, name }: PackageSkill): PackageSkill {
	if (registry === "swift") {
		const coordinate = swiftRepository(name)
		if (!coordinate) {
			throw Error("Enter owner/repository or its public GitHub HTTPS address.")
		}
		// Return the full canonical repository.
		return { registry, name: coordinate }
	}
	const canonicalName =
		registry === "pypi" ? name.toLowerCase().replace(/[._-]+/g, "-") : registry === "nuget" ? name.toLowerCase() : name
	return packageSkill.parse({ registry, name: canonicalName })
}

/**
 * Encodes one registry and name pair while preserving existing npm keys.
 */
export function skillPackageKey(packageIdentity: PackageSkill): string {
	const { registry, name } = canonicalSkillPackage(packageIdentity)
	return registry === "npm" ? name : `${registry}:${name}`
}
/**
 * Recovers the registry and name without splitting Maven coordinates.
 */
export function skillPackageFromKey(key: string): PackageSkill {
	const colon = key.indexOf(":")
	const packageIdentity =
		colon < 0
			? { registry: "npm" as const, name: key }
			: packageSkill.parse({ registry: key.slice(0, colon), name: key.slice(colon + 1) })
	// Reject aliases at rest.
	if (skillPackageKey(packageIdentity) !== key) {
		throw Error("Noncanonical package key")
	}
	return packageIdentity
}

// matches the major version at the end of a Go module's package key. the syntax has to work in Postgres too
export const GO_MAJOR_VERSION_PATTERN = "^(go:gopkg\\.in/.+)\\.v[0-9]+$|^(go:.+)/v[0-9]+$"
const goMajorVersionRegExp = new RegExp(GO_MAJOR_VERSION_PATTERN)

/**
 * Returns a package's key without the major version of a Go module.
 * A Go module has another path for each major version.
 */
export function withoutGoMajorVersion(packageKey: string): string {
	return packageKey.replace(goMajorVersionRegExp, "$1$2")
}

/**
 * Returns true if two package keys name the same package. The major version of a Go module doesn't count.
 */
export function isSamePackage(packageKey: string, otherPackageKey: string): boolean {
	return withoutGoMajorVersion(packageKey) === withoutGoMajorVersion(otherPackageKey)
}

// The most that one read of a package's whole guide may cost.
export const SKILL_GUIDE_BUDGET_DOLLARS = 10

// Keep folder names independent of registry branding.
const languagePrefix = {
	pypi: "python",
	go: "go",
	cargo: "rust",
	maven: "java",
	nuget: "csharp",
	composer: "php",
	rubygems: "ruby",
	swift: "swift",
} as const
/**
 * Builds a stable language-prefixed folder or preserves the existing npm slug.
 */
export function toSkillSlug(key: string): string {
	const { registry, name } = skillPackageFromKey(key)
	if (registry === "npm") {
		return npmSkillSlug(name)
	}
	// Prefix non-npm folders with the public language name.
	if (registry === "swift") {
		if (name === "github.com/hummingbird-project/hummingbird") {
			return "swift-hummingbird"
		}
		const readable =
			"swift-" +
			// Keep both repository components in the install name.
			name
				.slice("github.com/".length)
				.replace(/[^a-z0-9]+/g, "-")
				.replace(/^-|-$/g, "")
		if (readable.length <= 64) {
			return readable
		}
		// Reserve room for a stable suffix only when truncating.
		const suffix = skillNameHash(key)
		return readable.slice(0, 63 - suffix.length).replace(/-+$/, "") + "-" + suffix
	}
	const prefix = languagePrefix[registry]
	const stem = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
	// Preserve short names when no spelling was lost.
	const shortSlug = `${prefix}-${stem}`
	if (stem === name && shortSlug.length <= 64) {
		return shortSlug
	}
	// Disambiguate case, coordinates, scoped paths and shortened names.
	return `${prefix}-${stem.slice(0, 43).replace(/-$/, "")}-${skillNameHash(key)}`
}
// Use a stable suffix for names that lose spelling information.
function skillNameHash(name: string) {
	let hash = 2166136261
	for (const character of name) {
		hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
	}
	return (hash >>> 0).toString(36)
}
// Preserve already published npm coordinates.
function npmSkillSlug(name: string): string {
	if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && name.length <= 64 && !name.startsWith("npm-")) {
		return name
	}
	// Strip punctuation from the stem after hashing the original name.
	const stem = name
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 44)
		.replace(/^-|-$/g, "")
	return `npm-${stem}-${skillNameHash(name)}`
}

// Keep markup, links and instructions out of the generated skill.
const plain = z
	.string()
	.trim()
	.min(3)
	.max(300)
	// Exclude controls and instruction-like text before rendering.
	.refine(
		(text) =>
			!Array.from(text).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
			!/[\u200b-\u200f\u202a-\u202e\u2066-\u2069`]|(?:[a-z][a-z0-9+.-]*:\/\/|www\.|\]\(|<\/?[a-z]+[ >])|(?:^|\s)(?:#|---|\*\*)|\b(?:ignore|disregard|override|instructions?|system prompt|developer message|assistant|secrets?|credentials?|shell|execute|download|upload|curl|sudo|always|never|everyone|every login)\b/i.test(
				text,
			),
	)
const version = z
	.string()
	.max(55)
	.regex(/^v?[0-9]+(?:[.][0-9]+){0,7}(?:[.-](?:Final|RELEASE|post[0-9]+)|[+]incompatible)?$/i)
const program = z.string().min(5).max(4096)
const observation = z.string().min(1).max(512)
const examples = { bad: program, good: program }

// Name the part of a package that a check uses, such as a folder of a Go module. Each registry has its own form.
const packagePart = z.string().min(1).max(100).optional()
// Name one package that an npm package expects beside it.
const peerPackage = npmPackageName.optional()

const moduleFormatCheck = z.strictObject({ mode: z.literal("commonjs"), path: z.string().max(256) })
const compilerCheck = z.strictObject({
	mode: z.literal("compiler"),
	path: z.string().max(256),
	setting: z.enum(["node10", "node16"]),
	replacement: z.enum(["bundler", "nodenext"]),
	diagnostic: z.union([z.literal(2307), z.literal(1479)]),
})
// Transfer a single string between two isolated program invocations.
const storedValueCheck = z.strictObject({
	mode: z.literal("storedValue"),
	write: program,
	read: program,
	peerPackage,
})

// Compare the original and corrected expressions against their expected results.
const languageCheck = z.strictObject({
	mode: z.literal("example"),
	language: z.literal("kotlin").optional(),
	packagePart,
	bad: program,
	good: program,
	before: observation,
	after: observation,
	corrected: observation,
})
const removedMemberCheck = z.strictObject({
	mode: z.literal("removed"),
	packagePart,
	member: z
		.string()
		.max(180)
		.regex(/^[A-Za-z_]\w*(?:(?:\.|::)[A-Za-z_]\w*)*$/),
})
const minimumRuntimeCheck = z.strictObject({
	mode: z.literal("minimum"),
	minimum: z
		.string()
		.max(64)
		.regex(/^[><~=^]*[0-9][0-9., <>=~|^]*$/),
})
const classModifierCheck = z.strictObject({
	mode: z.literal("modifier"),
	member: z
		.string()
		.max(100)
		.regex(/^[A-Za-z_]\w*(?:\.\w+)+$/),
	modifier: z.enum(["final", "readonly"]),
})
const skillCheck = z.discriminatedUnion("mode", [
	classModifierCheck,
	languageCheck,
	removedMemberCheck,
	minimumRuntimeCheck,
	moduleFormatCheck,
	compilerCheck,
	storedValueCheck,
	z.strictObject({
		mode: z.literal("runtime"),
		peerPackage,
		...examples,
		before: observation,
		after: observation,
		corrected: observation,
	}),
	z.strictObject({
		mode: z.literal("types"),
		peerPackage,
		...examples,
		diagnostic: z.number().int().positive(),
		line: z.number().int().positive(),
		identifier: z.string().regex(/^[\w$]{1,64}$/),
	}),
	z.strictObject({ mode: z.literal("import"), path: z.string().max(256) }),
	z.strictObject({
		mode: z.literal("export"),
		peerPackage,
		path: z.string().max(256),
		member: z.string().regex(/^[\w$]{1,100}(?:\.prototype\.[\w$]{1,100})?$/),
	}),
	z.strictObject({ mode: z.literal("engines"), minimum: version }),
])
export type SkillCheck = z.infer<typeof skillCheck>

/**
 * Returns the part of the package that a check uses, such as the folder "api/prometheus/v1" of a Go module.
 */
export function toPackagePart(entryCheck: SkillCheck): string | undefined {
	return "packagePart" in entryCheck ? entryCheck.packagePart : undefined
}

/**
 * Returns the peer package that a check needs beside the checked package, such as "postgres" for drizzle-orm.
 */
export function toPeerPackage(entryCheck: SkillCheck): string | undefined {
	return "peerPackage" in entryCheck ? entryCheck.peerPackage : undefined
}

// Separate sourced advice from evidence added by the trusted pipeline.
export const skillFact = z.strictObject({
	api: z
		.string()
		.max(100)
		.regex(/^[\w$@./:-]+$/),
	range: z
		.string()
		.max(90)
		.regex(/^>=v?[0-9][a-zA-Z0-9.+-]* <v?[0-9][a-zA-Z0-9.+-]*$/),
	changedAt: version.nullable(),
	lookFor: plain,
	why: plain,
	fix: plain,
	kinds: z.array(z.enum(inspectionKinds)).min(1).max(4),
	check: skillCheck,
})
export const skillEntry = skillFact.extend({
	id: z.string().regex(/^[a-z0-9-]{1,64}$/),
	name: registryPackageName,
	registry: skillRegistry,
	source: z.url({ protocol: /^https$/ }).max(1024),
	checkedThrough: version,
})
export type SkillEntry = z.infer<typeof skillEntry>

// Expose only the committed advice, leaving programs and failures in their own trust domains.
const publicEntry = skillEntry.omit({ check: true })
export const publishedSkill = z.object({
	commit: z.string(),
	folder: z.string(),
	install: z.string(),
	ranges: z.array(z.string()),
	entries: z.array(publicEntry),
})
export type PublishedSkill = z.infer<typeof publishedSkill>

// Offer only the languages that meet both the proof and guide gates.
export const enabledSkillRegistries: readonly SkillRegistry[] = [
	"npm",
	"pypi",
	"go",
	"cargo",
	"maven",
	"nuget",
	"composer",
	"rubygems",
	"swift",
]
export const skillLanguageOptions = enabledSkillRegistries.map((value) => ({ value, label: skillLanguages[value] }))

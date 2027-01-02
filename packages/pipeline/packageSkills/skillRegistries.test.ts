import { expect, test } from "bun:test"
import {
	canonicalSkillPackage,
	packageSkill,
	type SkillRegistry,
	skillPackageFromKey,
	skillPackageKey,
	toSkillSlug,
} from "@carlnotes/contracts/packageSkills"
import { assertLanguageCheck } from "./languageSkillChecks"
import { readSkillProposals } from "./proposeSkillEntries"
import { renderSkillFiles, skillContainsVersion, skillDigest, verifiedSkillEntry } from "./renderSkillFiles"
import { renderSkillPublication } from "./renderSkillPublication"
import { githubDirectoryTreeSha } from "./skillCheckReport"
import { packageGuideUrls, type SkillEvidence, skillSourceLocation, stablePackageVersions } from "./skillGuideSources"
import { skillReleaseMetadata } from "./skillPackageReleases"
import { recheckSkillRange } from "./skillReleaseChecks"
import { listGuideReleaseNotes } from "./skillReleaseNotes"

const pairs = [
	["npm", "demo"],
	["cargo", "demo"],
	["pypi", "demo"],
	["nuget", "demo"],
	["rubygems", "demo"],
	["maven", "org.demo:demo"],
	["go", "example.org/demo/v3"],
	["composer", "demo/demo"],
	["swift", "github.com/owner/demo"],
] as const

test("round-trip registry keys without interpreting the Maven colon or dropping a Go suffix", () => {
	const keys = pairs.map(([registry, name]) => skillPackageKey({ registry, name }))
	expect(new Set(keys).size).toBe(pairs.length)
	expect(new Set(keys.map(toSkillSlug)).size).toBe(pairs.length)
	expect(keys.map(skillPackageFromKey)).toEqual(pairs.map(([registry, name]) => ({ registry, name })))
	// Preserve existing npm paths and readable language prefixes.
	expect(keys[0]).toBe("demo")
	expect(toSkillSlug(keys[1]!)).toBe("rust-demo")
	expect(toSkillSlug(keys[2]!)).toBe("python-demo")
})

test("normalize only registry aliases and refuse path traversal and package selectors", () => {
	expect(canonicalSkillPackage({ registry: "nuget", name: "Example.Data" }).name).toBe("example.data")
	expect(canonicalSkillPackage({ registry: "pypi", name: "Foo_Bar.Tools" }).name).toBe("foo-bar-tools")
	expect(() => skillPackageFromKey("pypi:Demo")).toThrow()
	// Try all untrusted spellings against each parser.
	for (const [registry, name] of pairs) {
		for (const suffix of ["@latest", "/../x", ";echo", "?url", " #", "\nmore"]) {
			expect(packageSkill.safeParse({ registry, name: name + suffix }).success).toBe(false)
		}
	}
})

function evidence(registry: SkillRegistry, name: string): SkillEvidence {
	const version = registry === "go" ? "v3.0.0" : "3.0.0"
	const versions = registry === "go" ? ["v2.1.0", version, "v3.1.0"] : ["2.1.0", version, "3.0.1"]
	return {
		name,
		registry,
		version,
		versions,
		url: "https://example.org/library/migration",
		text: "## Upgrade to 3.0\nThe OldThing type was removed. Use the new type.",
	}
}

async function removal(source: SkillEvidence, member = "OldThing") {
	const result = (
		await readSkillProposals(
			JSON.stringify({
				changes: ["OldThing removed"],
				entries: [{ check: { mode: "removed", member } }],
			}),
			source,
		)
	)[0]
	// Surface the reason for a rejected fixture.
	if (!result?.entry) {
		throw Error(result?.reason)
	}
	return result.entry
}
test("derive the Swift tools requirement from a release with a predecessor", async () => {
	const source = {
		...evidence("swift", "github.com/apple/swift-crypto"),
		version: "5.0.0",
		versions: ["4.5.2", "5.0.0", "5.4.0"],
		url: "https://github.com/apple/swift-crypto/releases/tag/5.0.0",
		text: "Swift Crypto 5.0.0 requires Swift 6.2 or later.",
	}
	const reply = JSON.stringify({
		changes: ["Requires Swift 6.2"],
		entries: [{ check: { mode: "minimum", minimum: "6.2" } }],
	})
	const result = (await readSkillProposals(reply, source))[0]
	expect(result?.entry?.why).toBe("The package requires Swift tools version 6.2.")
	expect(result?.entry?.checkedThrough).toBe("5.4.0")
	// Keep the public fact identical to the one in the external verifier's versioned folder.
	const expected = verifiedSkillEntry({
		api: "minimum",
		range: ">=5.0.0 <6.0.0",
		changedAt: "5.0.0",
		lookFor: "Builds using an older Swift toolchain.",
		why: "The package requires Swift tools version 6.2.",
		fix: "Use a Swift toolchain that supports the required tools version.",
		kinds: ["upgrades"],
		check: { mode: "minimum", minimum: "6.2" },
		id: "2c9c5deb9dc45d8798cea41a50b26d36",
		name: "github.com/apple/swift-crypto",
		registry: "swift",
		source: "https://github.com/apple/swift-crypto/releases/tag/5.0.0",
		checkedThrough: "5.4.0",
	})
	expect(result?.entry).toEqual(expected)
	// Pin the exact folder bytes accepted by the independent verifier.
	const topicId = "019253f3-4444-4555-8777-123456789abc"
	const files = renderSkillPublication(skillPackageKey(expected), [expected], topicId)
	expect(skillDigest(files)).toBe("990a04898c70a89081dc783dcaf59228000b29714f9dff302c6d7563b4c51709")
	expect(skillContainsVersion(expected, "5.0.0")).toBeTrue()
	for (const version of ["main", "f".repeat(40), "6.0.0", "v5.1.0+incompatible", "5.00.1"]) {
		expect(skillContainsVersion(expected, version)).toBeFalse()
	}
	// Reject an unsupported minimum and an unverified change boundary.
	expect((await readSkillProposals(reply, { ...source, text: "Bug fixes only." }))[0]?.entry).toBeUndefined()
	expect((await readSkillProposals(reply, { ...source, versions: ["5.0.0"] }))[0]?.entry).toBeUndefined()
})

// Prove identical names and APIs have independent revisions.
test("bind advice, retirement and the publication folder to one registry", async () => {
	const python = await removal(evidence("pypi", "demo"))
	const rust = await removal(evidence("cargo", "demo"))
	expect(python.id).not.toBe(rust.id)
	// Reject a foreign entry before rendering any files.
	expect(() => renderSkillFiles("pypi:demo", [rust])).toThrow()
	expect(() => renderSkillFiles("demo", [python])).toThrow()
	expect(renderSkillFiles("pypi:demo", [python])["skills/python-demo/SKILL.md"]).toContain("# demo")
	expect(() => verifiedSkillEntry({ ...python, registry: "npm" })).toThrow()
})

test("respect version order, retractions and the original release links", () => {
	const url = "https://github.com/example/demo/releases/tag/2.10"
	const meta = skillReleaseMetadata(
		{ registry: "pypi", name: "demo" },
		{
			latestStablePackageVersion: "2.10",
			packageRepositoryUrl: "https://github.com/example/demo",
			packageMetadataByVersion: { "2.10": {}, "2.11": { isRetracted: true }, "2.9": {}, "2.10rc2": {} },
			publishedAtByPackageVersion: {},
			url: "https://pypi.org/project/demo",
			archived: false,
			changes: [{ url, version: "2.10", text: "New release" }],
		},
	)
	expect(stablePackageVersions(meta)).toEqual(["2.9", "2.10"])
	expect(skillSourceLocation(meta, url)?.version).toBe("2.10")
	expect(skillSourceLocation(meta, url.replace("example/demo", "else/demo"))).toBeUndefined()
	expect(skillSourceLocation(meta, url.replace("2.10", "2.9"))).toBeUndefined()
	expect(skillSourceLocation(meta, "https://registry.npmjs.org/demo")).toBeUndefined()
})
// Recheck a range without changing package identity.
test("recheck each native range in registry order and preserve the Go major", async () => {
	const entry = await removal(evidence("go", "example.org/demo/v3"))
	expect(recheckSkillRange(entry, ["v3.12.0", "v3.2.0", "v4.0.0"])?.checkedThrough).toBe("v3.12.0")
	expect(() => verifiedSkillEntry({ ...entry, name: "example.org/demo/v2" })).toThrow()
	expect(skillContainsVersion({ registry: "nuget", range: ">=1.0.0.1 <2.0.0" }, "1.0.0.2")).toBe(true)
	expect(skillContainsVersion({ registry: "rubygems", range: ">=2.1 <3.0" }, "2.10.0.1")).toBe(true)
})

test("parse syntax without evaluating dependencies or accepting unrelated programs", async () => {
	const check = {
		mode: "example",
		bad: "pkg.OldThing(None)",
		good: "pkg.OldThing(0)",
		before: "value:0",
		after: "error:TypeError",
		corrected: "value:0",
	}
	const advice = {
		api: "OldThing",
		kinds: ["upgrades"],
		lookFor: "Calls to OldThing.",
		why: "OldThing raises TypeError.",
		fix: "Pass the documented argument.",
	}
	const source = evidence("pypi", "demo")
	const read = async (bad: string) =>
		(
			await readSkillProposals(
				JSON.stringify({ changes: ["OldThing argument changed"], entries: [{ ...advice, check: { ...check, bad } }] }),
				source,
			)
		)[0]
	expect((await read(check.bad))?.entry).toBeDefined()
	// Check both a syntax error and a name outside the allowed surface.
	for (const bad of [
		"pkg.OldThing(+)",
		"pkg.OldThing(os.getenv('test'))",
		"pkg.OldThing(open('file'))",
		"pkg.OldThing(ENV.get('key'))",
		"pkg.OldThing(ProcessBuilder())",
		"other.value()",
		"pkg.OldThing() ; exec('x')",
	]) {
		expect((await read(bad))?.entry).toBeUndefined()
	}
})

test("use one Go version prefix on the documentation site", () => {
	const tag = "v3.2.0"
	const meta = {
		registry: "go",
		name: "example.org/demo/v3",
		versions: { [tag]: {} },
		homepage: "https://example.org/demo",
		"dist-tags": { latest: tag },
	} as const
	expect(packageGuideUrls(meta)).toContain("https://example.org/demo/v3/changelog")
})

test("match registry name bounds and preserve aliases", () => {
	for (const [registry, length] of [
		["pypi", 200],
		["nuget", 100],
		["composer", 200],
	] as const) {
		const prefix = registry === "composer" ? "vendor/" : ""
		const name = prefix + "x".repeat(length - prefix.length)
		expect(packageSkill.safeParse({ registry, name }).success).toBe(true)
		expect(packageSkill.safeParse({ registry, name: `${name}y` }).success).toBe(false)
	}
})
// Exercise the canonical note links for both affected registries.
test("normalize only release links verified by the Inspection readers", () => {
	for (const [registry, name, version, raw, canonical] of [
		[
			"nuget",
			"demo",
			"2.0.0",
			"https://www.nuget.org/packages/demo/2.0.0#releasenotes-body-tab",
			"https://www.nuget.org/packages/demo/2.0.0",
		],
		[
			"go",
			"github.com/example/demo/sub/v2",
			"v2.0.0",
			"https://github.com/example/demo/releases/tag/sub%2Fv2.0.0",
			"https://github.com/example/demo/releases/tag/sub/v2.0.0",
		],
	] as const) {
		const meta = skillReleaseMetadata(
			{ registry, name },
			{
				latestStablePackageVersion: version,
				packageMetadataByVersion: { [version]: {} },
				publishedAtByPackageVersion: {},
				url: canonical,
				archived: false,
				changes: [{ url: raw, version, text: "The public API changed." }],
			},
		)
		expect(listGuideReleaseNotes(meta).map(({ url }) => url)).toEqual([canonical])
		expect(skillSourceLocation(meta, canonical)?.version).toBe(version)
		expect(skillSourceLocation(meta, `${canonical}#unexpected`)).toBeUndefined()
	}
})
// Guard the verified prefix of an upgrade when later releases restore behavior.
test("end the affected range at the first release that restores the API", async () => {
	const release = { ...(await removal(evidence("pypi", "demo"))), registry: "composer" as const, name: "vendor/demo" }
	const stableVersions = ["2.6.0", "3.0.0", "3.1.0", "3.1.1"]
	const shortenedEntry = recheckSkillRange(
		{ ...release, changedAt: "3.0.0", range: ">=3.0.0 <4.0.0", checkedThrough: "3.1.1" },
		stableVersions,
		"3.1.0",
	)
	expect(shortenedEntry).toMatchObject({ range: ">=3.0.0 <3.1.0", checkedThrough: "3.0.0" })
})

test("require a complete immutable workflow directory before trusting a PR receipt", () => {
	const sha = "a".repeat(40)
	const listing = { truncated: false, tree: [{ path: ".github", type: "tree", sha }] }
	expect(githubDirectoryTreeSha(listing)).toBe(sha)
	expect(() => githubDirectoryTreeSha({ ...listing, truncated: true })).toThrow()
	expect(() => githubDirectoryTreeSha({ ...listing, tree: [{ path: ".github", type: "blob", sha }] })).toThrow()
})

test.each<[registry: "pypi" | "composer", packageName: string, good: string, refusedCalls: string[]]>([
	[
		"pypi",
		"demo",
		"pkg.parse(1)",
		[
			'getattr(getattr(pkg.adapters, "os"), "system")("id")',
			'pkg.adapters.operator.attrgetter("os.system")(pkg.adapters)("id")',
			'pkg.adapters.importlib.import_module("subprocess").run(["id"])',
		],
	],
	[
		"composer",
		"acme/kettle",
		"Acme\\Kettle\\Pot::of(1)",
		[
			'Acme\\Kettle\\Pot::of(("shell_" . "exec")("id"))',
			'Acme\\Kettle\\Pot::of("shell_exec"("id"))',
			'Acme\\Kettle\\Pot::of(["Acme", "of"]("id"))',
			'Acme\\Kettle\\Pot::of(array_map("shell_exec", ["id"]))',
		],
	],
])("refuse a call of %s that names its function in a text", async (registry, packageName, goodCall, refusedCalls) => {
	const sampleEntry = { ...(await removal(evidence("pypi", "demo"))), registry, name: packageName }
	const exampleCheck = {
		mode: "example" as const,
		bad: goodCall.replace("1", "2"),
		good: goodCall,
		before: "value:1",
		after: "error:TypeError",
		corrected: "value:1",
	}
	expect(assertLanguageCheck({ ...sampleEntry, check: exampleCheck })).toBe(true)
	for (const refusedCall of refusedCalls) {
		expect(() => assertLanguageCheck({ ...sampleEntry, check: { ...exampleCheck, bad: refusedCall } })).toThrow(
			"Forbidden operation",
		)
	}

	// a text with a bracket is no call
	const callWithTextArguments = goodCall.replace("1", '"a (b)", "(c)"')
	expect(assertLanguageCheck({ ...sampleEntry, check: { ...exampleCheck, bad: callWithTextArguments } })).toBe(true)
})

test("bind Ruby and C# calls to a complete namespace outside string arguments", async () => {
	for (const registry of ["rubygems", "nuget"] as const) {
		const sample = { ...(await removal(evidence("pypi", "demo"))), registry }
		const check = {
			mode: "example" as const,
			bad: "Demo.Parse(1)",
			good: "Demo.Parse(2)",
			before: "value:1",
			after: "error:TypeError",
			corrected: "value:1",
		}
		// Check both expressions independently of the package name in string literals.
		expect(assertLanguageCheck({ ...sample, check })).toBe(true)
		for (const call of ['Other.Parse("Demo.Name")', "OtherDemo.Parse(1)"]) {
			expect(() => assertLanguageCheck({ ...sample, check: { ...check, bad: call } })).toThrow("namespace")
			expect(() => assertLanguageCheck({ ...sample, check: { ...check, good: call } })).toThrow("namespace")
		}
	}
})

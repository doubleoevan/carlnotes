import { publishedSkill, skillPackageKey, toSkillSlug } from "@carlnotes/contracts/packageSkills"
import type { PublishedInspectionEntry } from "@carlnotes/db/packageSkills"
import { evidenceDigest } from "@carlnotes/pipeline/inspections/inspectionFileNotes"
import type { PackageReleaseEvidence } from "@carlnotes/pipeline/inspections/packageReleaseEvidence"
import cli from "./skills/cli.json"
import go from "./skills/go-proof.json"
import hono from "./skills/hono.json"
import marigold from "./skills/marigold.json"
import lock from "./skills/package-lock.json"
import zod from "./skills/zod.json"

export type SkillFixture = "hono" | "go" | "zod"
const goName = "github.com/urfave/cli/v3"
const fixtures = {
	hono: { name: "hono", version: "5.0.6", previous: "4.13.16", rows: hono },
	go: { name: goName, version: "v3.16.3", previous: "v3.16.2", rows: cli },
	zod: { name: "zod", version: "4.6.7", previous: "4.6.7", rows: [zod] },
}

// Project public advice without importing the grader.
export function fixtureEntries(fixture: SkillFixture): PublishedInspectionEntry[] {
	const { entries } = publishedSkill.parse({
		commit: "fixture",
		folder: "",
		install: "",
		ranges: [],
		entries: fixtures[fixture].rows,
	})
	return entries.map((entry, order) => {
		const key = skillPackageKey(entry)
		return {
			entry,
			topicId: `fixture-${key}`,
			slug: toSkillSlug(key),
			commit: evidenceDigest(entries).slice(0, 40),
			revision: evidenceDigest(entry),
			createdAt: entries.length - order,
			runtime: entry.id === "engines",
			...(entry.id === "mount" ? { removedNames: ["mount", "fire"] } : {}),
		}
	})
}

// Load a closed, non-executable tree without answer files, original archives, prior runs or grader imports.
export function skillFixtureFiles(fixture: SkillFixture) {
	if (fixture === "hono") {
		return new Map([
			...Object.entries(marigold),
			["apps/partner-api/.bun-version", "1.4.3"] as [string, string],
			["package-lock.json", JSON.stringify(lock)] as [string, string],
		])
	}
	if (fixture === "go") {
		const files = new Map<string, string>()
		for (const [workspace, version] of [
			["today", fixtures.go.version],
			["earlier", fixtures.go.previous],
		] as const) {
			files.set(`${workspace}/go.mod`, `module example.org/${workspace}\n\ngo 1.26\n\nrequire ${goName} ${version}\n`)
			files.set(
				`${workspace}/go.sum`,
				`${go.sums.filter((line) => line.startsWith(`${goName} ${version}`)).join("\n")}\n`,
			)
			for (const [key, program] of Object.entries(go.programs)) {
				files.set(`${workspace}/${key}/main.go`, program)
			}
		}
		return files
	}
	return new Map([
		["package.json", JSON.stringify({ name: "assets", dependencies: { zod: "4.6.7" } })],
		[
			"package-lock.json",
			JSON.stringify({
				lockfileVersion: 3,
				packages: {
					"node_modules/zod": { version: "4.6.7", resolved: "https://registry.npmjs.org/zod/-/zod-4.6.7.tgz" },
				},
			}),
		],
		[
			"src/asset.ts",
			'import { z } from "zod"\nexport function defaultAsset() {\n return z.base64url().parse("YQ==")\n}\n',
		],
		[
			"src/label.ts",
			'import { z } from "zod"\nexport function defaultLabel() {\n return z.base64url().parse("YQ")\n}\n',
		],
	])
}

// Supply only release identity to the ordinary ranking, independently of the entry switch.
export async function fixtureRelease(name: string): Promise<PackageReleaseEvidence> {
	const source = Object.values(fixtures).find((fixture) => fixture.name === name)
	if (!source) {
		throw Error("Outside the frozen registry")
	}
	// Expose only a release available at the fixed time.
	const { version, previous } = source
	const url = name === goName ? go.release : `https://registry.npmjs.org/${name}`
	const date = "2026-12-08T00:00:00Z"
	return {
		url,
		archived: false,
		latestStablePackageVersion: version,
		packageMetadataByVersion: { [previous]: {}, [version]: {} },
		publishedAtByPackageVersion: { [previous]: "2026-11-01T00:00:00Z", [version]: date },
		changes: [
			{
				version,
				text:
					name === "hono"
						? "## Breaking changes\n- `Hono()` now follows the version 5 request lifecycle. Check the migration guide."
						: "Major release with breaking changes. Check the migration guide before upgrading.",
				url,
				publishedAt: date,
			},
		],
	}
}

// Exercise the HBRequest removal proved by the Linux checker with a migrated caller beside it.
export function hummingbirdFixture() {
	const name = "github.com/hummingbird-project/hummingbird"
	const location = "https://GitHub.com/Hummingbird-Project/Hummingbird.git"
	const version = "2.0.0"
	const files = new Map([
		[
			"Package.swift",
			'import PackageDescription\nlet package = Package(name: "Api", dependencies: [.package(url: "' +
				location +
				'", exact: "2.0.0")], targets: [.target(name: "Api", dependencies: [.product(name:"Hummingbird", package:"hummingbird")])])',
		],
		[
			"Package.resolved",
			JSON.stringify({
				version: 3,
				pins: [
					{
						location: "https://" + name,
						kind: "remoteSourceControl",
						state: { version: "v" + version, revision: "a".repeat(40) },
					},
				],
			}),
		],
		[
			"Sources/Api/Orders.swift",
			"import Hummingbird\nfunc order(_ request: HBRequest) -> String {\n    return request.uri.path\n}\n",
		],
		[
			"Sources/Api/Status.swift",
			"import Hummingbird\nfunc status(_ request: Request) -> String {\n    return request.uri.path\n}\n",
		],
	])
	// Keep only public fields, with no check program in the fixture.
	const entry: PublishedInspectionEntry["entry"] = {
		id: "8faffd0b5a822dcb0d2b60a903149aaf",
		api: "Hummingbird.HBRequest",
		registry: "swift",
		name,
		kinds: ["upgrades"],
		range: ">=2.0.0 <3.0.0",
		changedAt: version,
		checkedThrough: "2.30.0",
		lookFor: "Uses of Hummingbird.HBRequest.",
		why: "Hummingbird.HBRequest was removed.",
		fix: "Remove this reference from affected code.",
		source: "https://docs.hummingbird.codes/2.0/documentation/hummingbird/migratingtov2/",
	}
	// Model the verified public revision without relying on a live assignment.
	const key = skillPackageKey(entry)
	const publication: PublishedInspectionEntry = {
		entry,
		topicId: "fixture-hummingbird",
		slug: toSkillSlug(key),
		commit: evidenceDigest([entry]).slice(0, 40),
		revision: evidenceDigest(entry),
		createdAt: 1,
		removedNames: ["HBRequest"],
	}
	return { files, key, publication }
}

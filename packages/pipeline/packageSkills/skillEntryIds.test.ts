import { expect, test } from "bun:test"
import { type SkillCheck, type SkillEvidence, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import { readDraftEntry } from "./guideRepositoryTestFixtures"

const KAFKA_PACKAGE_KEY = "go:github.com/confluentinc/confluent-kafka-go/v2"

// entries of three published Skills: the package, the release that made the change, the check and the entry's id
const PUBLISHED_ENTRIES: [packageKey: string, changedAt: string, check: SkillCheck, entryId: string][] = [
	["hono", "5.0.0", { mode: "import", path: "hono/bun" }, "1919ff519a7fc944b6e54de39a76137c"],
	["hono", "5.0.0", { mode: "import", path: "hono/vercel" }, "cad6008afe9836b7fed91f0782b36db0"],
	["hono", "3.0.0", { mode: "import", path: "hono/serve-static" }, "57b4acc89f6c91969c744bafa736d177"],
	["hono", "5.0.0", { mode: "commonjs", path: "hono" }, "571977bf73aa59ddad9ec0eb033a4e73"],
	["hono", "5.0.0", { mode: "engines", minimum: "22.12.0" }, "904965903a5801aa617a03da002866d2"],
	[
		"hono",
		"5.0.0",
		toExportCheck({ path: "hono", member: "Hono.prototype.mount" }),
		"90bf55ee0609d764ca06f227c9ae1882",
	],
	[
		"hono",
		"5.0.0",
		toExportCheck({ path: "hono/utils/url", member: "getQueryStrings" }),
		"94552661cd0779b19ce471ec92a5ceb3",
	],
	[
		"hono",
		"5.0.0",
		{ mode: "compiler", path: "hono/cookie", setting: "node10", replacement: "bundler", diagnostic: 2307 },
		"70b5ca400665c907dbe11e15680683c6",
	],
	["zod", "4.0.0", toExportCheck({ path: "zod", member: "onumber" }), "0421e6815242a476e64c8da4a7401181"],
	[
		"zod",
		"4.0.0",
		toExportCheck({ path: "zod", member: "ZodString.prototype.ip" }),
		"29ee2fe5b9ad2035f7b56ed4eef3f7e0",
	],
	[
		"zod",
		"4.0.0",
		toExportCheck({ path: "zod", member: "ZodObject.prototype.deepPartial" }),
		"401b771d5a0de4da3b165aca6dc461fd",
	],
	[KAFKA_PACKAGE_KEY, "v2.16.0", { mode: "minimum", minimum: "1.26.0" }, "0e23ae5c768bf2e9fb95e9f6edae651f"],
	[KAFKA_PACKAGE_KEY, "v2.14.2", { mode: "minimum", minimum: "1.25.0" }, "570542ddbde2119e110406d401944902"],
]

test.each(PUBLISHED_ENTRIES)(
	"a published entry of %s from %s keeps its id",
	async (packageKey, changedAt, check, skillEntryId) => {
		// a minimum has no replacement, because its advice comes from the check alone
		const replacementField = check.mode === "minimum" ? {} : { replacement: "Use the documented replacement." }
		const changeText = `${JSON.stringify(check)} for Node.js, CommonJS and ES modules`
		const guideSection = toGuideSection({ packageKey, changedAt, changeText })
		expect((await readDraftEntry({ ...replacementField, check }, guideSection)).id).toBe(skillEntryId)
	},
)

test("an example keeps the id of its change line", async () => {
	const exampleAdvice = {
		api: "parse",
		kinds: ["upgrades"],
		lookFor: "Calls to parse.",
		why: "parse rejects an empty text.",
	}
	const sharedObservations = { before: "value:0", corrected: "value:1" }
	const runtimeCheck = {
		mode: "runtime",
		bad: 'import { parse } from "demo"; export default async () => parse("")',
		good: 'import { parse } from "demo"; export default async () => parse("1")',
		after: "error:TypeError",
		...sharedObservations,
	}
	const pythonCheck = {
		mode: "example",
		bad: 'pkg.parse("")',
		good: 'pkg.parse("1")',
		after: "error:ValueError",
		...sharedObservations,
	}

	// compare with the ids of entries whose check names no package part
	for (const [packageKey, check, skillEntryId] of [
		["demo", runtimeCheck, "7bcd77bd2eef1b86a76a451112b1b212"],
		["pypi:demo", pythonCheck, "c25549326d8461d04de0509e6220f3ea"],
	] as const) {
		const guideSection = toGuideSection({
			packageKey,
			changedAt: "3.0.0",
			changeText: "parse now rejects an empty text.",
		})
		expect((await readDraftEntry({ ...exampleAdvice, fix: "Pass a text to parse.", check }, guideSection)).id).toBe(
			skillEntryId,
		)
	}
})

function toExportCheck({ path, member }: { path: string; member: string }): SkillCheck {
	return { mode: "export", path, member }
}

type GuideSectionOptions = { packageKey: string; changedAt: string; changeText: string }

// a guide section about one release of a package. the package has an earlier release too
function toGuideSection({ packageKey, changedAt, changeText }: GuideSectionOptions): SkillEvidence {
	const { registry, name } = skillPackageFromKey(packageKey)
	const earlierVersion = changedAt.startsWith("v") ? "v2.0.0" : "2.0.0"
	return {
		registry,
		name,
		url: "https://example.org/changelog",
		text: `## v${changedAt.replace(/^v/, "")}\n${changeText}`,
		version: changedAt,
		versions: [earlierVersion, changedAt],
	}
}

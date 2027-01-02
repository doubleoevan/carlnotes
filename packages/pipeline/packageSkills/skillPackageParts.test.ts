// checks that name a part of a package, such as a folder of a Go module, or a peer of an npm package
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import {
	type SkillEntry,
	type SkillEvidence,
	type SkillRegistry,
	skillFact,
	skillPackageFromKey,
	skillRegistryIds,
} from "@carlnotes/contracts/packageSkills"
import * as skillEntryWriter from "@carlnotes/models/skillEntryWriter"
import { readDraftEntry, readDraftProposal } from "./guideRepositoryTestFixtures"
import { assertLanguageCheck } from "./languageSkillChecks"
import { prepareSkillProposals } from "./proposeSkillEntries"
import { verifiedSkillEntry } from "./renderSkillFiles"
import { isSameSkillChange } from "./skillEntryFromProposal"
import { skillProofKey } from "./skillGuideReads"

afterEach(() => {
	mock.restore()
})

// a real package of each registry that has package parts: the package part, a name in the part, and the API that the
// public text has for the name
const PACKAGE_PARTS: [packageKey: string, packagePart: string, member: string, api: string][] = [
	["go:github.com/prometheus/client_golang", "api/prometheus/v1", "TSDBBlocksStats", "v1.TSDBBlocksStats"],
	["pypi:beautifulsoup4", "bs4", "BeautifulSoup", "bs4.BeautifulSoup"],
	["pypi:google-cloud-storage", "google.cloud.storage", "Client", "google.cloud.storage.Client"],
	["rubygems:google-protobuf", "google/protobuf", "Google::Protobuf::Map", "Google::Protobuf::Map"],
	["cargo:serde", "derive", "Serialize", "Serialize"],
	["nuget:nunit", "nunit.framework", "NUnit.Framework.Assert", "NUnit.Framework.Assert"],
]

test.each(PACKAGE_PARTS)("a removal in %s names the part %s", async (packageKey, packagePart, member, api) => {
	const guideSection = toGuideSection({ packageKey, text: `${member} was removed.` })
	const entryWithPackagePart = await readDraftEntry({ check: { mode: "removed", packagePart, member } }, guideSection)
	expect(entryWithPackagePart).toMatchObject({
		api,
		lookFor: `Uses of ${api}.`,
		why: `${api} was removed.`,
		check: { mode: "removed", packagePart, member },
	})

	// the same name without the package part is another change with its own proof
	const entryWithoutPackagePart = await readDraftEntry({ check: { mode: "removed", member } }, guideSection)
	expect(entryWithoutPackagePart.id).not.toBe(entryWithPackagePart.id)
	expect(skillProofKey(entryWithoutPackagePart)).not.toBe(skillProofKey(entryWithPackagePart))
})

test("the API of an example starts with the package part, even if the writer leaves out the part", async () => {
	const goGuideSection = toGuideSection({
		packageKey: "go:example.org/acme/v3",
		text: "client.Parse now rejects an empty text.",
	})
	const pythonGuideSection = toGuideSection({ packageKey: "pypi:acme", text: "Parse now rejects an empty text." })
	for (const [guideSection, packagePart, packagePartPrefix] of [
		[goGuideSection, "api/client", "client."],
		[pythonGuideSection, "acme_client.text", "acme_client.text."],
	] as const) {
		// write the name without and with its package part
		for (const draftApi of ["Parse", `${packagePartPrefix}Parse`]) {
			const exampleEntry = await readDraftEntry(toExampleEntryDraft({ api: draftApi, packagePart }), guideSection)
			expect(exampleEntry.api).toBe(`${packagePartPrefix}Parse`)
			expect(exampleEntry.why).toBe(`${draftApi} returns 2.`)
		}
	}
})

test("two package parts can have the same call", async () => {
	const guideSection = toGuideSection({
		packageKey: "go:example.org/acme/v3",
		text: "Parse now rejects an empty text.",
	})
	const toExampleEntry = (packagePart?: string): Promise<SkillEntry> =>
		readDraftEntry(toExampleEntryDraft({ api: "Parse", packagePart }), guideSection)
	const exampleEntries = [await toExampleEntry(), await toExampleEntry("client"), await toExampleEntry("server")]

	// each entry keeps its own id and its own proof
	expect(new Set(exampleEntries.map(({ id }) => id)).size).toBe(3)
	expect(new Set(exampleEntries.map(skillProofKey)).size).toBe(3)
	expect(exampleEntries.map(({ api }) => api)).toEqual(["Parse", "client.Parse", "server.Parse"])
})

test("a package part needs the spelling of its registry", async () => {
	const refusedPackagePartsByRegistry: Partial<Record<SkillRegistry, string[]>> = {
		go: ["internal", "client/internal/text", "../other", "client/", "/client", "example.com/other", "client other"],
		pypi: ["_private", "acme._private", "acme-client", "acme/client", "acme.", "acme.io"],
		rubygems: ["../other", "acme.rb", "acme/", "/etc/passwd"],
		cargo: ["derive,std", "derive std", "-derive", "--all-features"],
		nuget: ["../acme", "acme.dll/other", ".acme", "acme.com"],
	}
	for (const registry of skillRegistryIds.filter((skillRegistryId) => skillRegistryId !== "npm")) {
		const removalEntry = toRemovalEntry(registry)
		expect(verifiedSkillEntry(removalEntry).api).toBe("Acme.Parse")

		// a registry without package parts refuses every package part
		for (const packagePart of refusedPackagePartsByRegistry[registry] ?? ["client", "acme", "default"]) {
			const checkWithPackagePart = { mode: "removed", packagePart, member: "Acme.Parse" }
			expect(() => assertLanguageCheck({ ...removalEntry, check: checkWithPackagePart } as SkillEntry)).toThrow(
				"Unsupported package part",
			)
		}
	}

	// npm has import paths, so no check of npm has a package part
	const npmCheckWithPackagePart = { ...toPeerEntryDraft({ peerPackage: "postgres" }).check, packagePart: "client" }
	expect(skillFact.shape.check.safeParse(npmCheckWithPackagePart).success).toBe(false)
})

test("the API of an entry has to name the package part", async () => {
	const checkWithPackagePart = { mode: "removed", packagePart: "client", member: "Acme.Parse" } as const
	expect(() => verifiedSkillEntry({ ...toRemovalEntry("go"), check: checkWithPackagePart })).toThrow(
		"Name the package part in the API",
	)
})

test("a section that names only the package part names no API", async () => {
	const guideSection = toGuideSection({ packageKey: "go:example.org/acme/v3", text: "The client package is faster." })
	const skillProposal = await readDraftProposal(
		{ check: { mode: "removed", packagePart: "client", member: "Parse" } },
		guideSection,
	)
	expect(skillProposal?.entry).toBeUndefined()
	expect(skillProposal?.reason).toContain("source")
})

test("only the four npm checks that run or compile a program can name a peer", async () => {
	const skillCheckSchema = skillFact.shape.check
	const checkModesWithPeer = skillCheckSchema.options
		.filter((checkModeSchema) => "peerPackage" in checkModeSchema.shape)
		.map(({ shape }) => shape.mode.value)
	expect(checkModesWithPeer.sort()).toEqual(["export", "runtime", "storedValue", "types"])

	// the checks of the other registries and an import check refuse a peer
	const peerPackage = "postgres"
	expect(skillCheckSchema.safeParse({ mode: "removed", member: "Parse", peerPackage }).success).toBe(false)
	expect(skillCheckSchema.safeParse({ ...toExampleEntryDraft({ api: "Parse" }).check, peerPackage }).success).toBe(
		false,
	)
	expect(skillCheckSchema.safeParse({ mode: "import", path: "drizzle-orm/pg", peerPackage }).success).toBe(false)
})

test("a program can import the peer that its check names, if the package declares the peer", async () => {
	const guideSection = {
		...toGuideSection({ packageKey: "drizzle-orm", text: "drizzle now returns an object with the client." }),
		peerPackages: ["postgres", "pg"],
	}
	const peerEntry = await readDraftEntry(toPeerEntryDraft({ peerPackage: "postgres" }), guideSection)
	expect(peerEntry.check).toMatchObject({ mode: "runtime", peerPackage: "postgres" })

	// each refusal names what the writer can change
	const refusedEntryDrafts: [draft: object, peerPackages: string[], reason: string][] = [
		[toPeerEntryDraft({}), ["postgres"], "Unrelated import"],
		[toPeerEntryDraft({ peerPackage: "postgres" }), ["pg"], "The package does not declare this peer"],
		[toPeerEntryDraft({ peerPackage: "postgres" }), [], "The package does not declare this peer"],
		[toPeerEntryDraft({ peerPackage: "postgres", secondImportPath: "left-pad" }), ["postgres"], "Unrelated import"],
		[
			toPeerEntryDraft({ peerPackage: "postgres", hasPackageImport: false }),
			["postgres"],
			"Import the checked package",
		],
	]
	for (const [entryDraft, peerPackages, refusalReason] of refusedEntryDrafts) {
		const skillProposal = await readDraftProposal(entryDraft, { ...guideSection, peerPackages })
		expect(skillProposal?.reason).toContain(refusalReason)
	}
})

test("the writer gets the peers of a section", async () => {
	const prepareSkillWriterSpy = spyOn(skillEntryWriter, "prepareSkillWriter").mockResolvedValue(undefined)
	const guideSection = toGuideSection({ packageKey: "drizzle-orm", text: "drizzle was removed." })
	await prepareSkillProposals({ ...guideSection, peerPackages: ["postgres", "pg"] })
	expect(prepareSkillWriterSpy.mock.lastCall?.[0]).toMatchObject({ peerPackages: ["postgres", "pg"] })

	// send no list of peers for a package without peers
	await prepareSkillProposals(guideSection)
	expect(prepareSkillWriterSpy.mock.lastCall?.[0]).not.toHaveProperty("peerPackages")
})

test("a repair can correct only the package part of its change", async () => {
	const guideSection = toGuideSection({
		packageKey: "go:example.org/acme/v3",
		text: "Parse and Format now reject an empty text.",
	})
	const toExampleEntry = (entryDraftOptions: ExampleEntryDraftOptions): Promise<SkillEntry> =>
		readDraftEntry(toExampleEntryDraft(entryDraftOptions), guideSection)
	const entryWithoutPackagePart = await toExampleEntry({ api: "Parse" })
	const clientPartEntry = await toExampleEntry({ api: "Parse", packagePart: "client" })

	// an entry with another package part or with no package part is about the same change
	const serverPartEntry = await toExampleEntry({ api: "Parse", packagePart: "server" })
	expect(isSameSkillChange({ failedEntry: entryWithoutPackagePart, repairedEntry: clientPartEntry })).toBe(true)
	expect(isSameSkillChange({ failedEntry: clientPartEntry, repairedEntry: serverPartEntry })).toBe(true)
	expect(isSameSkillChange({ failedEntry: clientPartEntry, repairedEntry: entryWithoutPackagePart })).toBe(true)

	// an entry with another name, another release or another kind of check is about another change
	for (const otherChangeEntry of [
		await toExampleEntry({ api: "Format", packagePart: "client" }),
		await toExampleEntry({ api: "Format" }),
		{ ...clientPartEntry, changedAt: "v3.0.0" },
		await readDraftEntry({ check: { mode: "removed", packagePart: "client", member: "Parse" } }, guideSection),
	]) {
		expect(isSameSkillChange({ failedEntry: entryWithoutPackagePart, repairedEntry: otherChangeEntry })).toBe(false)
	}
})

type EntryDraft = Record<string, unknown> & { check: object }
type ExampleEntryDraftOptions = { api: string; packagePart?: string }

// an example whose call returns another value after the release
function toExampleEntryDraft({ api, packagePart }: ExampleEntryDraftOptions): EntryDraft {
	const memberName = api.split(".").at(-1)
	return {
		api,
		kinds: ["upgrades"],
		lookFor: `Calls to ${api}.`,
		why: `${api} returns 2.`,
		fix: `Pass 3 to ${api}.`,
		check: {
			mode: "example" as const,
			...(packagePart ? { packagePart } : {}),
			bad: `pkg.${memberName}(1)`,
			good: `pkg.${memberName}(3)`,
			before: "value:1",
			after: "value:2",
			corrected: "value:1",
		},
	}
}

type PeerEntryDraftOptions = { peerPackage?: string; secondImportPath?: string; hasPackageImport?: boolean }

// a draft whose programs need the client of another package
function toPeerEntryDraft({
	peerPackage,
	secondImportPath,
	hasPackageImport = true,
}: PeerEntryDraftOptions): EntryDraft {
	const toPeerProgram = (argumentValue: number): string =>
		[
			`import { drizzle } from '${hasPackageImport ? "drizzle-orm/postgres-js" : "postgres/drizzle"}'`,
			"import postgres from 'postgres'",
			...(secondImportPath ? [`import other from '${secondImportPath}'`] : []),
			`export default async () => typeof drizzle(postgres('localhost'), ${argumentValue})`,
		].join("\n")
	return {
		api: "drizzle",
		kinds: ["upgrades"],
		lookFor: "Calls to drizzle.",
		why: "drizzle returns an object.",
		fix: "Read the object of drizzle.",
		check: {
			mode: "runtime" as const,
			...(peerPackage ? { peerPackage } : {}),
			bad: toPeerProgram(1),
			good: toPeerProgram(2),
			before: 'value:"function"',
			after: 'value:"object"',
			corrected: 'value:"function"',
		},
	}
}

// a valid entry for a removal, without a package part
function toRemovalEntry(registry: SkillRegistry): SkillEntry {
	const packageNameByRegistry: Partial<Record<SkillRegistry, string>> = {
		go: "example.org/acme/v3",
		maven: "org.acme:acme",
		composer: "acme/acme",
		swift: "github.com/acme/acme",
	}
	return {
		id: "removal",
		registry,
		name: packageNameByRegistry[registry] ?? "acme",
		api: "Acme.Parse",
		range: ">=3.0.0 <4.0.0",
		changedAt: "3.0.0",
		checkedThrough: "3.0.0",
		source: "https://example.org/changelog",
		kinds: ["upgrades"],
		lookFor: "Uses of Acme.Parse.",
		why: "Acme.Parse was removed.",
		fix: "Remove this reference from affected code.",
		check: { mode: "removed", member: "Acme.Parse" },
	}
}

// a guide section about the newest release of a package.
// the path of a Go module names the major version of that release
function toGuideSection({ packageKey, text: changeText }: { packageKey: string; text: string }): SkillEvidence {
	const { registry, name } = skillPackageFromKey(packageKey)
	const majorVersion = registry === "go" ? (/\/v(\d+)$/.exec(name)?.[1] ?? "1") : "3"
	const packageVersions = [`${majorVersion}.0.0`, `${majorVersion}.1.0`].map((versionNumber) =>
		registry === "go" ? `v${versionNumber}` : versionNumber,
	)
	return {
		registry,
		name,
		url: "https://example.org/changelog",
		text: `## v${majorVersion}.1.0\n${changeText}`,
		version: packageVersions[1]!,
		versions: packageVersions,
	}
}

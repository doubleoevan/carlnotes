// turns one proposal of the writer into a checked entry with its release bounds and its id
import {
	type SkillEntry,
	type SkillRegistry,
	skillFact,
	skillPackageKey,
	toPackagePart,
	toPeerPackage,
} from "@carlnotes/contracts/packageSkills"
import type { z } from "zod"
import { toMajorVersion, toVersionRules } from "../inspections/packageVersions"
import { toSourceReaderPath } from "../inspections/sourceReader"
import { toRecordedObservation } from "./exampleObservations"
import { toApiWithoutPackagePart, toPackagePartPrefix } from "./languageSkillChecks"
import { skillContainsVersion, skillDigest, verifiedSkillEntry } from "./renderSkillFiles"
import { checkSkillLiterals } from "./skillAdviceChecks"
import { isStructuralDraft, sourceNamesApi, structuralSkillAdvice } from "./skillEvidenceRules"
import type { SkillEvidence } from "./skillGuideSources"
import { checkMigrationAdvice } from "./skillMigrationAdvice"

// what the writer reads if Go's grammar refuses its example
const GO_EXAMPLE_RULE =
	"Use one Go expression with calls and values of pkg, literals, operators and no other package than context.Background(), context.TODO() and the durations of time. Statements, function literals, channels, comments, struct types and type assertions are refused"

/**
 * Returns the release that made the changes of a section, and the version range from that release to the end of its
 * major version. Returns undefined if the section names no published release.
 */
export function skillReleaseBounds(guideSection: SkillEvidence): { range: string; changedAt: string } | undefined {
	// Trust a first line that is only a version. Numbers in the next line can belong to a runtime or to an older release.
	const [sectionTitle = "", secondLine = ""] = guideSection.text.split("\n", 2)
	const sectionHeader = /^## v\d[\w.+-]*$/.test(sectionTitle) ? sectionTitle : `${sectionTitle} ${secondLine}`
	if (guideSection.registry && guideSection.registry !== "npm") {
		const { isStableVersion, compareVersions } = toVersionRules(guideSection.registry)
		const sectionMajorVersion = toMajorVersion(guideSection.version)
		// Require the version of a release page, or a version in the header with the section's major version.
		const stableVersions = guideSection.versions.filter(isStableVersion).sort(compareVersions)
		const taggedVersion = stableVersions.find(
			(stableVersion) =>
				guideSection.url.endsWith(`/releases/tag/${stableVersion}`) ||
				guideSection.url.endsWith(`/releases/tag/v${stableVersion}`),
		)

		// Take the last version in the header that has the section's major version.
		const headerVersions = Array.from(
			sectionHeader.matchAll(/\bv?(\d+(?:\.\d+)*)\b/gi),
			(versionMatch) => versionMatch[1]!,
		)
		const namedVersion = headerVersions
			.filter((headerVersion) => toMajorVersion(headerVersion) === sectionMajorVersion)
			.at(-1)

		// Start at the tag's version, or at the first stable version that the header's version names.
		const firstVersion =
			taggedVersion ??
			(namedVersion &&
				stableVersions.find(
					(stableVersion) =>
						stableVersion.replace(/^v/, "") === namedVersion ||
						stableVersion.replace(/^v/, "").startsWith(`${namedVersion}.`),
				))
		// Require a real boundary with an older release.
		if (!firstVersion || !stableVersions.some((stableVersion) => compareVersions(stableVersion, firstVersion) < 0)) {
			return
		}

		// End before the next major version.
		const nextMajorVersion = `${(guideSection.registry === "go" ? "v" : "") + (toMajorVersion(firstVersion) + 1)}.0.0`
		return { range: `>=${firstVersion} <${nextMajorVersion}`, changedAt: firstVersion }
	}
	// Match the npm release headings and tags.
	const headerVersions = Array.from(
		sectionHeader.matchAll(/\bv?(\d+\.\d+\.\d+)\b/gi),
		(versionMatch) => versionMatch[1]!,
	)
	const publishedHeaderVersion = headerVersions
		.filter((headerVersion) => guideSection.versions.includes(headerVersion))
		.at(-1)
	const headerMajorVersion = sectionHeader.match(/\bv(\d+)(?:\.0)?\b/i)?.[1]
	// Prefer the version of a verified release over numbers mentioned in its notes.
	const taggedVersion = guideSection.url.match(/\/releases\/tag\/v?(\d+\.\d+\.\d+)$/)?.[1]
	const firstVersion =
		taggedVersion ??
		publishedHeaderVersion ??
		(headerMajorVersion && !headerVersions.length ? `${headerMajorVersion}.0.0` : "")

	// Require a version that npm lists, and end before its next major version.
	if (!guideSection.versions.includes(firstVersion)) {
		return
	}
	return { range: `>=${firstVersion} <${Number(firstVersion.split(".")[0]) + 1}.0.0`, changedAt: firstVersion }
}

// Add the receiver to a method name of one or two characters. The source has to hold the example's call, and the advice
// has to name the receiver and the method.
function qualifySkillApi(proposedFact: z.infer<typeof skillFact>, guideSection: SkillEvidence): void {
	const { api, check, lookFor, why } = proposedFact
	if (!/^[A-Za-z_$][\w$]?$/.test(api) || !("bad" in check)) {
		return
	}
	// Require a complete word in the public advice as well as the package reference.
	const adviceText = `${lookFor} ${why}`
	const adviceWords: string[] = adviceText.match(/[\w$]+/g) ?? []
	if (!adviceWords.includes(api)) {
		return
	}
	// Require exactly one named receiver and no arguments that could alter its meaning.
	const receiverCalls = check.bad.matchAll(/\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\(\)\.([\w$]+)\(/g)
	const qualifiedNames = new Set<string>()
	for (const [callText, receiverName, memberName] of receiverCalls) {
		// The source has to hold the call, and the advice has to name its receiver.
		if (
			memberName !== api ||
			!receiverName ||
			!guideSection.text.includes(callText) ||
			!adviceText.includes(receiverName)
		) {
			continue
		}

		// One receiver can stand in the example several times.
		qualifiedNames.add(`${receiverName}.${api}`)
	}
	// Apply all the existing reference, length, prose and observation checks to the qualified name.
	if (qualifiedNames.size === 1) {
		proposedFact.api = [...qualifiedNames][0]!
	}
}

/**
 * Returns the checked entry of one proposal for a change of a guide section. Throws an error if the proposal, the
 * section or the check breaks a rule.
 */
export async function toSkillEntry(
	entryProposal: unknown,
	guideSection: SkillEvidence,
	changeLine: string,
): Promise<SkillEntry> {
	const isStructuralProposal = isStructuralDraft(entryProposal)
	const factInput = isStructuralProposal ? structuralSkillAdvice(entryProposal, guideSection.registry) : entryProposal
	if (!factInput || typeof factInput !== "object") {
		throw Error("Missing proposal for this change")
	}
	// Derive immutable release bounds before checking the program.
	const releaseBounds = skillReleaseBounds(guideSection)
	if (!releaseBounds) {
		throw Error("No published release for this change")
	}
	const proposedFact = skillFact.parse(limitRangeToMajorVersion({ ...releaseBounds, ...factInput }))
	if (!isStructuralProposal && !("bad" in proposedFact.check) && proposedFact.check.mode !== "storedValue") {
		throw Error("Give only check and replacement for a structural fact")
	}
	// Use the exact source-supported version and package.
	const registry = guideSection.registry ?? "npm"
	normalizeObservations(proposedFact)
	qualifySkillApi(proposedFact, guideSection)
	proposedFact.api =
		toPackagePartPrefix({ registry, check: proposedFact.check }) +
		toApiWithoutPackagePart({ registry, ...proposedFact })
	checkPeerPackage(proposedFact, guideSection)
	const firstVersion = proposedFact.range.slice(2).split(" ")[0]!
	// Locate the last stable release in the selected registry.
	const latestVersion = guideSection.versions
		.filter((packageVersion) => skillContainsVersion({ registry, range: proposedFact.range }, packageVersion))
		.sort(toVersionRules(registry).compareVersions)
		.at(-1)
	if (!latestVersion || firstVersion !== releaseBounds.changedAt || proposedFact.changedAt !== firstVersion) {
		throw Error("Unsupported change boundary")
	}
	// Bind the stable identity to an API actually named by this source.
	if (!sourceNamesApi(guideSection, proposedFact)) {
		throw Error("The source does not name this API or minimum")
	}
	// Bind exceptional literals to both the source and checked code.
	checkSkillLiterals(proposedFact, guideSection.text)
	checkMigrationAdvice(proposedFact, guideSection.text)
	const skillEntry = verifiedSkillEntry({
		...proposedFact,
		id: toSkillEntryId({ proposedFact, guideSection, changeLine }),
		name: guideSection.name,
		registry,
		source: guideSection.url,
		checkedThrough: latestVersion,
	})
	// Parse the source only after the shared input checks.
	if (skillEntry.check.mode === "example") {
		await parseLanguageExample(skillEntry.check.language ?? registry, skillEntry.check.bad)
		await parseLanguageExample(skillEntry.check.language ?? registry, skillEntry.check.good)
	}
	return skillEntry
}

// Refuse a peer that the package doesn't declare, because the checker would refuse to install it.
function checkPeerPackage({ check }: z.infer<typeof skillFact>, { peerPackages = [] }: SkillEvidence): void {
	const peerPackage = toPeerPackage(check)
	if (peerPackage && !peerPackages.includes(peerPackage)) {
		throw Error("The package does not declare this peer")
	}
}

type ToSkillEntryIdOptions = {
	proposedFact: z.infer<typeof skillFact>
	guideSection: SkillEvidence
	changeLine: string
}

// Derive a stable id from the package, the changed API and the release that changed it.
function toSkillEntryId({ proposedFact, guideSection, changeLine }: ToSkillEntryIdOptions): string {
	const { registry = "npm", name } = guideSection
	const entryIdentityParts = [
		skillPackageKey({ registry, name }),
		skillEntrySubject(proposedFact),
		proposedFact.changedAt,
	]
	// Keep separate changes to the same API while a repair keeps the original change line.
	if (proposedFact.check.mode === "example") {
		entryIdentityParts.push(changeLine)
	}
	// Keep type diagnostics distinct from runtime behavior.
	if (proposedFact.check.mode === "runtime" || proposedFact.check.mode === "types") {
		entryIdentityParts.push(proposedFact.check.mode, changeLine)
	}
	// Keep a name of one package part distinct from the same name in another part.
	const packagePart = toPackagePart(proposedFact.check)
	if (packagePart) {
		entryIdentityParts.push(packagePart)
	}
	return skillDigest(entryIdentityParts).slice(0, 32)
}

// an entry whose check failed, and the entry from the writer's repair
type SkillEntryRepair = { failedEntry: SkillEntry; repairedEntry: SkillEntry }

/**
 * Checks whether a repaired entry is about the same change. A repair gets another id if it changes the package part.
 */
export function isSameSkillChange({ failedEntry, repairedEntry }: SkillEntryRepair): boolean {
	if (failedEntry.id === repairedEntry.id) {
		return true
	}
	// Compare the package, the release, the mode of the check and the API without its package part.
	const hasPackagePart = [failedEntry, repairedEntry].some(({ check }) => toPackagePart(check))
	const [changeDigest, repairedChangeDigest] = [failedEntry, repairedEntry].map((skillEntry) =>
		skillDigest([
			skillPackageKey(skillEntry),
			skillEntry.changedAt,
			skillEntry.check.mode,
			toApiWithoutPackagePart(skillEntry),
		]),
	)
	return hasPackagePart && changeDigest === repairedChangeDigest
}

// Limit a range that has only a lower bound to the major version of that bound.
function limitRangeToMajorVersion(factInput: unknown): unknown {
	if (!factInput || typeof factInput !== "object" || !("range" in factInput) || typeof factInput.range !== "string") {
		return factInput
	}
	// Preserve an existing upper endpoint or any unsupported syntax for strict validation.
	const lowerBoundMatch = /^>=(\d{1,9})\.\d+\.\d+$/.exec(factInput.range)
	if (!lowerBoundMatch) {
		return factInput
	}
	return { ...factInput, range: `${factInput.range} <${Number(lowerBoundMatch[1]) + 1}.0.0` }
}

/**
 * Returns what an entry is about: its API, or the path, the member or the setting that its check names.
 */
export function skillEntrySubject({ api, check }: z.infer<typeof skillFact>): string {
	switch (check.mode) {
		case "modifier":
			return `${api}.${check.modifier}`
		case "storedValue":
			return `${api}.storedValue`
		// Distinguish compiler and module checks on the same path.
		case "commonjs":
			return `${check.path}.commonjs`
		case "compiler":
			return [check.path, check.setting, check.diagnostic].join(".")
		// Keep import and member removal identities stable.
		case "import":
			return check.path
		case "export":
			return `${check.path}.${check.member}`
		// Use the stable metadata field independently of the observed minimum.
		case "engines":
			return "engines.node"
		default:
			return api
	}
}

// Trim separator whitespace without changing a quoted value.
function normalizeObservations({ check }: z.infer<typeof skillFact>): void {
	if (check.mode === "runtime" || check.mode === "example") {
		for (const observationName of ["after", "before", "corrected"] as const) {
			check[observationName] = check[observationName].replace(/^(value|error):\s+/, "$1:")
			// Write the value of an example as compact JSON, as the checker does.
			if (check.mode === "example") {
				check[observationName] = toRecordedObservation(check[observationName])
			}
		}
	}
}

// Let the source reader parse the expression without opening any package.
async function parseLanguageExample(grammarKey: SkillRegistry | "kotlin", exampleExpression: string): Promise<void> {
	const parseExampleResult = Bun.spawn([toSourceReaderPath(), "--parse-skill-example", grammarKey], {
		stdin: new TextEncoder().encode(exampleExpression),
		env: {},
		timeout: 2000,
		stdout: "ignore",
		stderr: "ignore",
	})
	if ((await parseExampleResult.exited) !== 0) {
		throw Error(grammarKey === "go" ? GO_EXAMPLE_RULE : "Expected one valid expression in the package language")
	}
}

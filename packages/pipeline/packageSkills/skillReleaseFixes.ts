import type { SkillEntry } from "@carlnotes/contracts/packageSkills"
import { fetchPublicUrl } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "../inspections/githubRepositoryReader"
import type { RepositoryReader } from "../inspections/repositoryReader"
import { packageRepository } from "./skillGuideSources"
import type { SkillPackageMetadata } from "./skillPackageReleases"

// Keep explicit breaking changes apart from corrections in the same release.
function correctionLines(notes: string) {
	const fixes: string[] = []
	let sectionDepth = 0
	for (const line of notes.split(/\r?\n/)) {
		// Track the heading level until a sibling section starts.
		const heading = /^(#{1,6})\s+(.+)/.exec(line)
		if (heading && (!sectionDepth || heading[1]!.length <= sectionDepth)) {
			sectionDepth = /^(?:security |bug[ -]?)?(?:fixes|fixed|hardening|resolved issues)\b/i.test(heading[2]!)
				? heading[1]!.length
				: 0
		}
		// Leave an explicitly breaking commit and its replacement advice alone.
		if (/fix(?:\([^)]+\))?!:|breaking change/i.test(line)) {
			continue
		}
		// Discard author attribution and pull request links.
		if (sectionDepth || /^\s*(?:[-*+] )?(?:bug[ -]?)?fix(?:es|ed|\([^)]+\))?[:\s]/i.test(line)) {
			fixes.push(line.split(" by @")[0]!.split("https://")[0]!)
		}
	}
	return fixes
}

function namesCorrectedApi(fix: string, member: string) {
	// Ignore the conventional commit scope when matching an API.
	const detail = fix.replace(/^\s*(?:[-*+] )?fix\([^)]+\):/i, "")
	// Match a complete marked name in the release description.
	return (
		detail.split(/[^\w$]+/).includes(member) &&
		(/[A-Z_$]/.test(member) ||
			detail.includes(`\`${member}\``) ||
			detail.includes(`${member}(`) ||
			detail.includes(`.${member}`))
	)
}

// Check the operation the old program exercises, including when it observes state after a call.
function describesCorrection(entry: SkillEntry, notes: string) {
	const { check, api } = entry
	const example = "bad" in check ? check.bad : check.mode === "storedValue" ? check.read : ""
	if (!example) {
		return false
	}
	// Compare only programs with a reported correction.
	const fixes = correctionLines(notes)
	if (!fixes.length) {
		return false
	}
	const advice = [entry.lookFor, entry.why, entry.fix].join(" ").split(/[^\w$]+/)
	// Compare identifiers as whole words without interpreting source text as a regular expression.
	const member = api.split(/[.:]/).at(-1)!
	const awaited = new Set(Array.from(example.matchAll(/\bawait\s+([\w$]+)\s*\(\s*\)/g), (match) => match[1]))
	for (const fix of fixes) {
		const call = /\bafter\s+[`'"]?([A-Za-z_$][\w$]*)\(\)/i.exec(fix)?.[1]
		if (call && awaited.has(call) && advice.includes(call)) {
			return true
		}
		// A correction scoped to a named module must also occur in the release example and advice.
		const scope = /\bfix\(([\w-]{4,})\):/i.exec(fix)?.[1]?.toLowerCase()
		// Require the same scope in the program and the advice.
		if (
			scope &&
			entry.source.includes("/releases/tag/") &&
			example.toLowerCase().includes(scope) &&
			advice.some((word) => word.toLowerCase() === scope)
		) {
			// Skip the corrected operation.
			return true
		}
		// Require a named operation rather than the package name alone.
		if (namesCorrectedApi(fix, member) && member.toLowerCase() !== entry.name.toLowerCase()) {
			// Keep a separately announced change to the same API, such as a new error contract.
			return !announcesUpgrade(notes, fixes, member)
		}
	}
	return false
}

function announcesUpgrade(notes: string, fixes: string[], member: string) {
	return notes.split(/\r?\n/).some((line) => {
		const correction = fixes.some((text) => text && line.startsWith(text))
		return !correction && line.includes(`\`${member}\``) && /\b(?:now|no longer|breaking|instead)\b/i.test(line)
	})
}

function changeVersion(entry: SkillEntry) {
	return entry.changedAt ?? entry.range.slice(2).split(" ")[0]!
}

type ReleaseReader = Pick<RepositoryReader, "readRepository" | "readReleases">

function registryTagVersion(metadata: SkillPackageMetadata, prefix: string, tag: string) {
	const scoped = tag.startsWith(`${metadata.name}@`)
	if (prefix && !scoped) {
		return
	}
	// Preserve a version prefix required by the registry.
	const rawVersion = scoped ? tag.slice(metadata.name.length + 1) : tag
	return Object.hasOwn(metadata.versions, rawVersion) ? rawVersion : rawVersion.replace(/^v(?=\d)/, "")
}

async function collectReleaseNotes(
	metadata: SkillPackageMetadata,
	repo: { root: string; prefix: string },
	reader: ReleaseReader,
	versions: Set<string>,
	notes: Map<string, string>,
) {
	// Require public visibility before reading any release text.
	const repository = await reader.readRepository(repo.root)
	if (repository.visibility !== "public") {
		throw Error("Cannot confirm public release notes")
	}
	// Accept only a tag for this package, at a version in its registry record.
	for (let page = 1; page <= 3; page++) {
		const releases = await reader.readReleases(repository, 100, page)
		for (const release of releases) {
			// Bind the published tag to an exact registry version.
			const version = registryTagVersion(metadata, repo.prefix, release.tagName)
			if (release.publishedAt && version && versions.has(version) && Object.hasOwn(metadata.versions, version)) {
				notes.set(version, [notes.get(version), release.body].filter(Boolean).join("\n"))
			}
		}
		// Stop at the last release or once all the relevant versions have been checked.
		if (releases.length < 100 || [...versions].every((version) => notes.has(version))) {
			break
		}
	}
}

// Cross-check the guide with the package's own release labels without calling the writer again.
export async function excludeSkillReleaseFixes(
	metadata: SkillPackageMetadata,
	entries: SkillEntry[],
	signal: AbortSignal,
	reader: ReleaseReader = createGitHubRepositoryReader({
		fetchUrl: (url, init) =>
			fetchPublicUrl(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]) }),
	}),
) {
	const notes = new Map<string, string>()
	const versions = new Set(entries.map(changeVersion))
	// Reuse the release evidence already returned by each registry reader.
	for (const note of metadata.releaseNotes ?? []) {
		notes.set(note.version, [notes.get(note.version), note.text].filter(Boolean).join("\n"))
	}
	// Consult upstream only when the registry record needs the repository's release notes.
	const repo = packageRepository(metadata)
	if (
		repo &&
		versions.size &&
		(!metadata.releaseNotes?.length || entries.some((entry) => entry.source.startsWith(`${repo.root}/`)))
	) {
		// Match the registry versions to the release tags.
		await collectReleaseNotes(metadata, repo, reader, versions, notes)
	}
	// Filter a copy, keeping the full list for the final revision check.
	return entries.filter((entry) => !describesCorrection(entry, notes.get(changeVersion(entry)) ?? ""))
}

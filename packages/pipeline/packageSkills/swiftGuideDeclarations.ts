import type { SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { fetchPublicUrl } from "@carlnotes/server/publicFetch"
import { createGitHubRepositoryReader } from "../inspections/githubRepositoryReader"
import type { RepositoryReader } from "../inspections/repositoryReader"
import { migrationSourceText } from "./skillMigrationAdvice"
import type { SkillPackageMetadata } from "./skillPackageReleases"

// Look up only names the guide discusses, including a prefix removed across the whole module.
function guideNames(text: string) {
	const removedPrefix = text.match(/\bremoved?\s+(?:the\s+)?[“"']?([A-Z]\w{0,15})[”"']?\s+prefix\b/i)?.[1]
	const types = new Set<string>()
	for (const match of text.matchAll(/\b([A-Z]\w{1,63})\.[a-z]\w*\b/g)) {
		types.add(match[1]!)
	}
	// Look for the unprefixed type names in the guide.
	if (removedPrefix) {
		for (const name of text.match(/\b[A-Z]\w{2,63}\b/g) ?? []) {
			types.add(name)
		}
	}
	return { removedPrefix, types, words: new Set(text.match(/\b\w+\b/g)) }
}

// Keep only the declared identifiers and labels. Leave comments, strings and implementations behind.
function publicDeclarations(source: string, names: ReturnType<typeof guideNames>) {
	const lines: string[] = []
	let containingType: string | undefined
	// Read the spelling declared by the package.
	for (const line of source.split("\n")) {
		const declaration = line.match(/^public (?:(?:final|indirect) )?(class|struct|enum|actor|protocol) (\w+)\b/)
		if (declaration) {
			containingType = typeNamedInGuide(declaration[2]!, names)
			if (containingType) {
				lines.push(declaration[1] + " " + containingType)
			}
		}
		// End the current type at its closing brace.
		if (line.startsWith("}")) {
			containingType = undefined
		}
		if (containingType) {
			// Attach a property or case only to its declared owner.
			const member = publicMember(line, names.words)
			if (member) {
				lines.push(containingType + "." + member)
			}
		}
	}
	return lines
}

function typeNamedInGuide(name: string, names: ReturnType<typeof guideNames>) {
	const short =
		names.removedPrefix && name.startsWith(names.removedPrefix) ? name.slice(names.removedPrefix.length) : name
	return names.types.has(short) ? name : undefined
}

function publicMember(line: string, words: Set<string>) {
	// Keep property names that also appear in the guide.
	const property = line.match(/^(?: {4}|\t)public (?:let|var) (\w+)\b/)?.[1]
	if (property && words.has(property)) {
		return property
	}
	// Keep the full Swift case signature so the writer can distinguish argument labels.
	const enumCase = line.match(/^(?: {4}|\t)case (\w+)(\([\w:, [\].?<>]+\))/)
	if (enumCase && words.has(enumCase[1]!)) {
		return enumCase[1]! + enumCase[2]!
	}
}

type GuideReader = Pick<RepositoryReader, "readRepository" | "listTree" | "readFiles">

// Share the same public trees and file batches across sections of one guide.
export function swiftGuideReader(
	signal: AbortSignal,
	reader: GuideReader = createGitHubRepositoryReader({
		fetchUrl: (url, init) =>
			fetchPublicUrl(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]) }),
	}),
): GuideReader {
	const repositories = new Map<string, ReturnType<GuideReader["readRepository"]>>()
	const trees = new Map<string, ReturnType<GuideReader["listTree"]>>()
	const batches = new Map<string, ReturnType<GuideReader["readFiles"]>>()
	// Include the owner and repository in every cache key.
	return {
		readRepository: (url) => repositories.getOrInsertComputed(url, () => reader.readRepository(url)),
		listTree: (repository, commit) =>
			trees.getOrInsertComputed(JSON.stringify([repository.githubOwner, repository.githubName, commit]), () =>
				reader.listTree(repository, commit),
			),
		readFiles: (repository, commit, paths) =>
			batches.getOrInsertComputed(JSON.stringify([repository.githubOwner, repository.githubName, commit, paths]), () =>
				reader.readFiles(repository, commit, paths),
			),
	}
}

// Read public declarations at the two verified commits without running package code.
export async function swiftGuideDeclarations(
	packageMetadata: SkillPackageMetadata,
	section: SkillEvidence,
	signal: AbortSignal,
	reader: GuideReader = swiftGuideReader(signal),
) {
	// Require a name in migration text before making a request.
	const { name, text, version, versions } = section
	const previousVersion = versions[versions.indexOf(version) - 1]
	const names = guideNames(migrationSourceText(text))
	if (!previousVersion || !names.types.size) {
		return section
	}
	// Require a public Swift coordinate and a stable predecessor.
	if (
		packageMetadata.name !== name ||
		packageMetadata.registry !== "swift" ||
		!/^github\.com\/[\w-]+\/[\w.-]+$/.test(name)
	) {
		return section
	}
	// Bind both reads to this exact public package. Reject redirects and incomplete pairs.
	const commits = [previousVersion, version].map((pin) => packageMetadata.versions[pin]?.gitHead)
	if (!commits.every((commit) => commit && /^[a-f0-9]{40}$/.test(commit))) {
		return section
	}
	// Check visibility again at the canonical address.
	const repository = await reader.readRepository("https://" + name)
	const address = "github.com/" + repository.githubOwner + "/" + repository.githubName
	if (repository.visibility !== "public" || address.toLowerCase() !== name) {
		return section
	}
	// Limit source context to named types in the library, never tests or example apps.
	const declarations = await Promise.all(
		commits.map(async (commit, index) => {
			const tree = await reader.listTree(repository, commit!)
			// Match only Swift sources in the selected library.
			const paths = tree
				.filter(({ path, size }) => {
					const sourceType = path.match(/^Sources\/\w+\/(?:[\w-]+\/)*(\w+)\.swift$/)?.[1]
					return sourceType && names.types.has(sourceType) && size > 0 && size <= 64000
				})
				.map(({ path }) => path)
				.sort()
				.slice(0, 8)
			// Require every declaration to come from one of the requested paths.
			if (!paths.length) {
				return ""
			}
			// Prefer the file order in the tree over network completion order.
			const sources = await reader.readFiles(repository, commit!, paths)
			const lines = paths.flatMap((path) => publicDeclarations(sources.get(path) ?? "", names))
			return lines.length ? [index === 0 ? previousVersion : version, ...new Set(lines)].join("\n") : ""
		}),
	)
	// Leave the complete guide in place. Treat every declaration as untrusted evidence.
	const declarationText = declarations.filter(Boolean).join("\n")
	if (!declarationText || declarationText.length > 2048 || text.length + declarationText.length + 24 > 12000) {
		return section
	}
	return { ...section, text: text + "\n\n## Swift declarations\n" + declarationText }
}

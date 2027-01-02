// the draft of a new Skill of a Finding's package, and the name of the value that the server could not find
import { skillLanguages, skillPackageFromKey } from "@carlnotes/contracts/packageSkills"
import type { MakeSkillResponse, SkillDraft } from "@carlnotes/contracts/topicPayloads"
import { TOPIC_DRAFT_TAG_CHARS } from "@carlnotes/contracts/topics"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { isUnknownPackageError } from "@carlnotes/pipeline/inspections/packageRegistryFetch"
import { readPackageDisplayName } from "@carlnotes/pipeline/packageSkills/packageDisplayName"
import { packageRepository } from "@carlnotes/pipeline/packageSkills/skillGuideSources"
import { readSkillPackage } from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import { readSkillTeamLanguage } from "@carlnotes/pipeline/packageSkills/skillTeamLanguage"
import { reportError } from "@carlnotes/server/monitoring"
import { readSkillTeamOfLeader } from "./skillTeam"

// stop the README read after this time. the package's display name then comes from the other texts
const README_TIMEOUT_MS = 10_000

// a Finding's package and version, the address of its page, and what the maker wrote there
export type PackageFinding = { packageKey: string; packageVersion: string; pageUrl: string; releaseNotesText: string }

// a new Skill's draft, and the name of its missing field if there is one
type FilledSkillDraft = {
	skillDraft: SkillDraft
	missingField?: Extract<MakeSkillResponse, { skillDraft: unknown }>["missingField"]
}

/**
 * Returns the draft of a new Skill, filled in from the package's registry, its README and the Finding's page. The draft
 * names the Team of the package's language, if the user leads that Team.
 */
export async function readSkillDraft(
	userId: string,
	{ packageKey, packageVersion, pageUrl, releaseNotesText }: PackageFinding,
): Promise<FilledSkillDraft> {
	// read the package's metadata, or null if its registry doesn't confirm the package
	const packageSkill = skillPackageFromKey(packageKey)
	const packageMetadata = await readSkillPackage(packageKey).catch(ignoreReadError)
	const [packageDisplayName, skillLanguage] = await Promise.all([
		readPackageDisplayName({
			packageName: packageSkill.name,
			releaseNotesText,
			packageMetadata,
			signal: AbortSignal.timeout(README_TIMEOUT_MS),
		}),
		readSkillTeamLanguage({ packageKey, packageVersion }).catch(ignoreReadError),
	])
	const skillTeam = skillLanguage && (await readSkillTeamOfLeader(userId, skillLanguage))

	// the maker's release feed, then the page that explains the new version
	const repositoryUrl = packageMetadata && packageRepository(packageMetadata)?.root
	const skillSources: SkillDraft["sources"] = [
		...(repositoryUrl ? [{ sourceOption: "rss" as const, value: `${repositoryUrl}/releases.atom` }] : []),
		{ sourceOption: "url", value: pageUrl },
	]

	// go is a common word, so the tag of the Go Skills is golang
	const languageTag = skillLanguage === "go" ? "golang" : skillLanguage
	const skillTags = [packageDisplayName.toLowerCase(), languageTag ?? ""].filter(
		(skillTag) => skillTag !== "" && skillTag.length <= TOPIC_DRAFT_TAG_CHARS,
	)
	const skillPrompt = await loadPromptFragment("follow-package-releases", {
		packageDisplayName,
		languageName: skillLanguages[packageSkill.registry],
		packageName: packageSkill.name,
	})

	// without the package the form can't be saved at all, so it asks for the package first
	const missingTeamField = skillTeam ? undefined : "team"
	return {
		skillDraft: {
			name: `${packageDisplayName}: Releases & Upgrades`,
			prompt: skillPrompt.trim(),
			tags: skillTags,
			sources: skillSources,
			team: skillTeam,
			topicKind: "skill",
			packageSkill,
		},
		missingField: packageMetadata ? missingTeamField : "package",
	}
}

// leave a field empty if its read fails, and report a registry that doesn't respond
function ignoreReadError(readError: unknown): null {
	if (!isUnknownPackageError(readError)) {
		reportError(readError, "api-route")
	}
	return null
}

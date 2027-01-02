// the draft of a new Skill: the fields that the server fills in, and the name of the missing field
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { SkillTeamLanguage } from "@carlnotes/contracts/enums"
import { skillDraft as skillDraftSchema } from "@carlnotes/contracts/topicPayloads"
import { PackageRegistryError } from "@carlnotes/pipeline/inspections/packageRegistryFetch"
import * as releaseNotesPage from "@carlnotes/pipeline/majorReleases/readReleaseNotesPage"
import * as skillPackageReleases from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import * as skillTeamLanguage from "@carlnotes/pipeline/packageSkills/skillTeamLanguage"
import * as monitoring from "@carlnotes/server/monitoring"
import { readSkillDraft } from "./skillDraft"
import * as skillTeam from "./skillTeam"

// the Finding of zod 4.0.0, whose page is the maker's changelog
const zodFinding = {
	packageKey: "zod",
	packageVersion: "4.0.0",
	pageUrl: "https://zod.dev/v4/changelog",
	releaseNotesText: "Zod 4 is stable.",
}

// every language has a Team that the admin leads, and every repository has a README
beforeEach(() => {
	stubPackageRegistry({ skillLanguage: "typescript", repositoryUrl: "git+https://github.com/colinhacks/zod.git" })
	spyOn(skillTeam, "readSkillTeamOfLeader").mockImplementation(async (_userId, skillLanguage) => ({
		teamId: `team-${skillLanguage}`,
		name: `${skillLanguage} Skills`,
	}))
	spyOn(releaseNotesPage, "readReleaseNotesPage").mockResolvedValue(
		"Zod is a schema validation library. Temporal runs workflows.",
	)
})
afterEach(() => mock.restore())

test("a draft for zod has every field: the title, the prompt, the tags, the Sources and the Team", async () => {
	const { skillDraft, missingField } = await readSkillDraft("admin-1", zodFinding)
	expect(missingField).toBeUndefined()
	expect(skillDraftSchema.parse(skillDraft)).toEqual({
		name: "Zod: Releases & Upgrades",
		prompt:
			"Follow Zod (JavaScript / TypeScript package zod): new releases, breaking changes, deprecations, security fixes and upgrade steps. Keep what changes how code should be written, and name the version it applies to. Prefer the project's own release notes, changelog, migration guide and docs. Skip general JavaScript / TypeScript news, opinion pieces and tutorials that don't cover a specific version.",
		tags: ["zod", "typescript"],
		sources: [
			{ sourceOption: "rss", value: "https://github.com/colinhacks/zod/releases.atom" },
			{ sourceOption: "url", value: "https://zod.dev/v4/changelog" },
		],
		team: { teamId: "team-typescript", name: "typescript Skills" },
		topicKind: "skill",
		packageSkill: { registry: "npm", name: "zod" },
	})
})

test("two Temporal packages are two Skills, each with its own package, tags and Team", async () => {
	stubPackageRegistry({ skillLanguage: "python", repositoryUrl: "https://github.com/temporalio/sdk-python" })
	const pythonSkillDraft = (await readSkillDraft("admin-1", { ...zodFinding, packageKey: "pypi:temporalio" }))
		.skillDraft
	expect(pythonSkillDraft).toMatchObject({
		name: "temporalio: Releases & Upgrades",
		tags: ["temporalio", "python"],
		team: { teamId: "team-python" },
		packageSkill: { registry: "pypi", name: "temporalio" },
	})

	// a Go package gets the tag golang
	stubPackageRegistry({ skillLanguage: "go", repositoryUrl: "https://github.com/temporalio/sdk-go" })
	const goSkillDraft = (await readSkillDraft("admin-1", { ...zodFinding, packageKey: "go:go.temporal.io/sdk" }))
		.skillDraft
	expect(goSkillDraft).toMatchObject({
		name: "Temporal: Releases & Upgrades",
		tags: ["temporal", "golang"],
		team: { teamId: "team-go" },
		packageSkill: { registry: "go", name: "go.temporal.io/sdk" },
	})
	expect(goSkillDraft.prompt).toStartWith("Follow Temporal (Go package go.temporal.io/sdk): new releases")
})

test("a package that its registry does not confirm is the missing field, and the other fields are filled in", async () => {
	spyOn(skillPackageReleases, "readSkillPackage").mockRejectedValue(new Error("the registry is down"))
	const { skillDraft, missingField } = await readSkillDraft("admin-1", zodFinding)
	expect(missingField).toBe("package")
	expect(skillDraft).toMatchObject({
		name: "Zod: Releases & Upgrades",
		tags: ["zod", "typescript"],
		sources: [{ sourceOption: "url", value: "https://zod.dev/v4/changelog" }],
		team: { teamId: "team-typescript" },
		packageSkill: { registry: "npm", name: "zod" },
	})
})

test("a registry that is down is reported, and one that doesn't know the package is not", async () => {
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const readPackageSpy = spyOn(skillPackageReleases, "readSkillPackage")
	readPackageSpy.mockRejectedValue(new PackageRegistryError(404))
	expect((await readSkillDraft("admin-1", zodFinding)).missingField).toBe("package")
	expect(reportErrorSpy).not.toHaveBeenCalled()

	// the form still opens with what was found
	const registryOutage = new Error("the registry is down")
	readPackageSpy.mockRejectedValue(registryOutage)
	expect((await readSkillDraft("admin-1", zodFinding)).missingField).toBe("package")
	expect(reportErrorSpy.mock.calls).toEqual([[registryOutage, "api-route"]])
})

test("the Team is the missing field if the admin leads none for the language, or if the language is unknown", async () => {
	spyOn(skillTeam, "readSkillTeamOfLeader").mockResolvedValue(null)
	expect(await readSkillDraft("admin-1", zodFinding)).toMatchObject({
		missingField: "team",
		skillDraft: { team: null, tags: ["zod", "typescript"] },
	})

	// a registry that confirms the package and then fails gives no language
	spyOn(skillTeamLanguage, "readSkillTeamLanguage").mockRejectedValue(new Error("the registry is down"))
	expect(await readSkillDraft("admin-1", zodFinding)).toMatchObject({
		missingField: "team",
		skillDraft: { team: null, tags: ["zod"] },
	})
})

test("a package without a repository has the Finding's page as its one Source, and a long name is no tag", async () => {
	stubPackageRegistry({ skillLanguage: "csharp" })
	const packageKey = "nuget:microsoft.extensions.dependencyinjection.abstractions"
	expect((await readSkillDraft("admin-1", { ...zodFinding, packageKey })).skillDraft).toMatchObject({
		tags: ["csharp"],
		sources: [{ sourceOption: "url", value: "https://zod.dev/v4/changelog" }],
	})
})

// stub a registry that confirms every package, with this language and repository
function stubPackageRegistry({
	skillLanguage,
	repositoryUrl,
}: {
	skillLanguage: SkillTeamLanguage
	repositoryUrl?: string
}): void {
	spyOn(skillTeamLanguage, "readSkillTeamLanguage").mockResolvedValue(skillLanguage)
	spyOn(skillPackageReleases, "readSkillPackage").mockImplementation(async (packageKey) => ({
		name: packageKey,
		repository: repositoryUrl,
		versions: {},
		"dist-tags": { latest: "4.0.0" },
	}))
}

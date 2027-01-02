// the users, Teams, Findings, stubs and requests that the database tests of a Skill and of the Releases Topic share
import { spyOn } from "bun:test"
import type { SkillTeamLanguage } from "@carlnotes/contracts/enums"
import type { MakeSkillResponse } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { packageSkills, skillExtractions, skillPublications } from "@carlnotes/db/schema/packageSkills"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import * as viewerCounts from "@carlnotes/db/viewerCounts"
import * as skillPackageReleases from "@carlnotes/pipeline/packageSkills/skillPackageReleases"
import * as startSkillExtractions from "@carlnotes/pipeline/packageSkills/startSkillExtractions"
import * as topicImageRenders from "@carlnotes/pipeline/topicImages/topicImageRenders"
import * as topicIndexing from "@carlnotes/pipeline/topicIndexing"
import * as analytics from "@carlnotes/server/analytics"
import * as publicFetch from "@carlnotes/server/publicFetch"
import { eq, like } from "drizzle-orm"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { findingsRoute } from "./findingsRoute"
import * as saveHelpers from "./saveHelpers"
import * as saveTopicGate from "./saveTopicGate"

// every row and every package of these tests has this id in its name
export const testId = `make-skill-${crypto.randomUUID().slice(0, 8)}`
const dashlessTestId = testId.replaceAll("-", "")

// a package for each language, with the manifest or the POM that its language is read from
export const SKILL_PACKAGES = {
	typescript: { packageKey: `${testId}-kettle`, packageMetadata: { dependencies: {} } },
	vue: { packageKey: `${testId}-store`, packageMetadata: { peerDependencies: { vue: "^3.5.0" } } },
	java: { packageKey: `maven:com.example:${testId}-mapper`, packageMetadata: "<project><name>Mapper</name></project>" },
	kotlin: {
		packageKey: `maven:com.example:${testId}-client`,
		packageMetadata:
			"<project><dependencies><dependency><artifactId>kotlinx-coroutines-core</artifactId></dependency></dependencies></project>",
	},
	python: { packageKey: `pypi:${testId}-temporal`, packageMetadata: null },
	go: { packageKey: `go:go.${dashlessTestId}.io/sdk`, packageMetadata: null },
} as const

// the spy of the start of a new Skill's guide
type StartGuideSpy = ReturnType<typeof spyOn<typeof startSkillExtractions, "startSkillExtractions">>

/**
 * Stubs the gate before a new Topic's writes and the work after them, so no test calls a model, Temporal or Redis.
 */
export function stubCreateTopicSideEffects(): void {
	spyOn(saveTopicGate, "toTopicSaveRejection").mockResolvedValue(null)
	spyOn(saveHelpers, "startFirstScan").mockResolvedValue(undefined)
	spyOn(topicImageRenders, "startTopicImageRender").mockResolvedValue(undefined as never)
	spyOn(topicIndexing, "notifyIndexNowOfTopicChange").mockImplementation(() => {})
	spyOn(viewerCounts, "addViewer").mockResolvedValue(undefined)
	spyOn(analytics, "trackEvent").mockImplementation(() => {})
}

/**
 * Stubs the work around a new Skill, and returns the spy of the start of its guide.
 */
export function stubMakeSkillSideEffects(): StartGuideSpy {
	stubCreateTopicSideEffects()
	stubRegistries()
	return spyOn(startSkillExtractions, "startSkillExtractions").mockResolvedValue(undefined)
}

/**
 * Deletes the users and the Teams of these tests, with everything that the users and the Teams own.
 */
export async function deleteTestUsersAndTeams(): Promise<void> {
	await db.delete(users).where(like(users.id, `${testId}%`))
	await db.delete(teams).where(like(teams.id, `${testId}%`))
}

/**
 * Deletes the pages and the packages of these tests. A package keeps its row after its Skill is gone.
 */
export async function deleteTestResourcesAndPackages(): Promise<void> {
	await db.delete(resources).where(like(resources.id, `${testId}%`))

	// delete the rows that name a package before the package
	for (const packageNamePattern of [`%${testId}%`, `%${dashlessTestId}%`]) {
		await db.delete(skillExtractions).where(like(skillExtractions.name, packageNamePattern))
		await db.delete(skillPublications).where(like(skillPublications.name, packageNamePattern))
		await db.delete(packageSkills).where(like(packageSkills.name, packageNamePattern))
	}
}

/**
 * Taps Make a Skill once and returns the id of the Skill that opens, or the response as text if none opens.
 */
export async function requestSkillId({ userId, findingId }: { userId: string; findingId: string }): Promise<string> {
	const makeSkillResponse = await requestMakeSkillResponse({ userId, findingId })
	return "id" in makeSkillResponse ? makeSkillResponse.id : JSON.stringify(makeSkillResponse)
}

/**
 * Taps Make a Skill once and returns the response.
 */
export async function requestMakeSkillResponse({
	userId,
	findingId,
}: {
	userId: string
	findingId: string
}): Promise<MakeSkillResponse> {
	return (await sendMakeSkillRequest({ userId, findingId })).json()
}

/**
 * Sends the request of one tap on Make a Skill.
 */
export async function sendMakeSkillRequest({
	userId,
	findingId,
}: {
	userId: string
	findingId: string
}): Promise<Response> {
	return toSignedInApp(findingsRoute, userId).request(
		`/topic-findings/${findingId}/skill`,
		toJsonRequest({ scheduledTimeZone: "America/Los_Angeles" }),
	)
}

// the registries confirm every package, and return the metadata that decides its language. GitHub returns no README
function stubRegistries(): void {
	spyOn(skillPackageReleases, "readSkillPackage").mockImplementation(async (packageKey) => ({
		name: packageKey,
		repository: `https://github.com/example/${testId}`,
		versions: {},
		"dist-tags": { latest: "2.0.0" },
	}))
	spyOn(publicFetch, "fetchPublicUrl").mockImplementation(async (url) => {
		const { host, pathname } = new URL(url)
		const requestedPackage = Object.values(SKILL_PACKAGES).find(({ packageKey }) =>
			pathname.includes(packageKey.split(":").at(-1) ?? packageKey),
		)
		if (!requestedPackage?.packageMetadata || host === "github.com") {
			return new Response(null, { status: 404 })
		}

		// a Maven package's metadata is XML, and every other package's is JSON
		return typeof requestedPackage.packageMetadata === "string"
			? new Response(requestedPackage.packageMetadata)
			: Response.json(requestedPackage.packageMetadata)
	})
}

/**
 * Adds a user with this role and returns the user's id.
 */
export async function insertUser(accountRole: "user" | "admin"): Promise<string> {
	const id = `${testId}-${crypto.randomUUID()}`
	await db
		.insert(users)
		.values({ id, name: id, email: `${id}@example.com`, username: id, usernameNormalized: id, role: accountRole })
	return id
}

/**
 * Adds a Team with this leader and returns the Team's id. A named language moves here from the Team that has it.
 */
export async function insertTeam(leaderId: string, skillLanguage?: SkillTeamLanguage): Promise<string> {
	const id = `${testId}-${crypto.randomUUID()}`
	if (skillLanguage) {
		await db.update(teams).set({ skillLanguage: null }).where(eq(teams.skillLanguage, skillLanguage))
	}

	// the Team and its leader
	await db.insert(teams).values({ id, name: id, skillLanguage })
	await db.insert(teamMembers).values({ teamId: id, userId: leaderId, role: "leader" })
	return id
}

/**
 * Adds an admin who leads a Team for each language.
 */
export async function insertAdminWithTeams(
	skillLanguages: SkillTeamLanguage[],
): Promise<{ adminId: string; teamIdsByLanguage: Partial<Record<SkillTeamLanguage, string>> }> {
	const adminId = await insertUser("admin")
	const teamIdsByLanguage: Partial<Record<SkillTeamLanguage, string>> = {}
	for (const skillLanguage of skillLanguages) {
		teamIdsByLanguage[skillLanguage] = await insertTeam(adminId, skillLanguage)
	}
	return { adminId, teamIdsByLanguage }
}

/**
 * Returns the address of the page that a package's Finding is about.
 */
export function toFindingPageUrl(packageKey: string): string {
	return `https://example.com/${encodeURIComponent(packageKey)}/2.0.0`
}

/**
 * Adds a Finding about this package to a public Topic of the owner.
 */
export async function insertFinding({ ownerId, packageKey }: { ownerId: string; packageKey: string }): Promise<string> {
	const sharedRowId = `${testId}-${crypto.randomUUID()}`
	const pageUrl = toFindingPageUrl(packageKey)
	await db.insert(topics).values({ id: sharedRowId, ownerId, name: "Releases", visibility: "public" })
	await db.insert(scans).values({ id: sharedRowId, topicId: sharedRowId, ownerId })

	// two Findings about one package share one Resource, so the Resource may already exist
	await db
		.insert(resources)
		.values({ id: sharedRowId, url: pageUrl, kind: "read", title: packageKey })
		.onConflictDoNothing()
	const [findingResource] = await db.select().from(resources).where(eq(resources.url, pageUrl))
	await db.insert(findings).values({
		id: sharedRowId,
		topicId: sharedRowId,
		resourceId: findingResource?.id ?? "",
		scanId: sharedRowId,
		relevanceScore: 0.7,
		packageKey,
		packageVersion: "2.0.0",
	})
	return sharedRowId
}

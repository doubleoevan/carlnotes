// Make a Skill, the tap that turns a Finding's package into a Skill Topic
import type { MakeSkillResponse } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { loadSkillTopicsOfFindings } from "@carlnotes/db/findingSkills"
import { findings, resources } from "@carlnotes/db/schema/scans"
import { readResourceText } from "@carlnotes/pipeline/chat/retrieveFindings"
import { eq } from "drizzle-orm"
import type { AnalyticsProperties } from "../currentUser"
import { toNewTopicSource } from "../tool/topicSourceTools"
import { type CreateTopicResult, createTopic } from "./createTopic"
import { isTopicFindingVisible } from "./findingPermissions"
import { skillSaveFailure } from "./packageSkill"
import { type PackageFinding, readSkillDraft } from "./skillDraft"

// the schedule that a new Topic's form starts with
const SKILL_FORM_SCHEDULE = { frequency: "weekly", scheduledTime: "09:00", scheduledDayOfWeek: "monday" } as const

// the Skill that opens, a draft that misses a value, a Finding about no package, or a refusal of the save
export type MakeSkillResult =
	| CreateTopicResult
	| ReturnType<typeof skillSaveFailure>
	| ({ status: "incomplete" } & Extract<MakeSkillResponse, { skillDraft: unknown }>)
	| { status: "notFound" }

type MakeSkillOptions = {
	userId: string
	findingId: string
	scheduledTimeZone?: string
	analyticsProperties: AnalyticsProperties
}

/**
 * Creates the Skill of a Finding's package with every field filled in, or returns the Skill that the package has. If a
 * value is missing, it creates nothing and returns the draft. The caller checks that the user is an admin.
 */
export async function makeSkill({
	userId,
	findingId,
	scheduledTimeZone,
	analyticsProperties,
}: MakeSkillOptions): Promise<MakeSkillResult> {
	const findingPage = await loadFindingPage(findingId)
	if (!findingPage || !(await isTopicFindingVisible(userId, findingId))) {
		return { status: "notFound" }
	}

	// return the Skill that the package already has
	const existingSkillId = await loadSkillTopicId(findingId)
	if (existingSkillId) {
		return { status: "created", id: existingSkillId }
	}

	// the stored page, or its snippet if the storage does not return the page
	const { contentKey, snippet, ...packageFinding } = findingPage
	const releaseNotesText = await readResourceText(contentKey, snippet)

	// return the draft if a value is missing, for the admin to fill in
	const { skillDraft, missingField } = await readSkillDraft(userId, { ...packageFinding, releaseNotesText })
	if (missingField) {
		return { status: "incomplete", skillDraft, missingField }
	}

	// save the Skill as the Skill form does, with the same checks, first Scan and guide
	const { name, prompt, tags, packageSkill, team, sources } = skillDraft
	const createTopicResult = await createTopic(
		userId,
		{
			name,
			prompt,
			tags,
			packageSkill,
			visibility: "public",
			...SKILL_FORM_SCHEDULE,
			scheduledTimeZone,
			isPodcastEnabled: true,
			inviteEmails: [],
			draftTeamId: team?.teamId,
			sources: sources.flatMap(({ sourceOption, value }) => toNewTopicSource(sourceOption, value) ?? []),
		},
		analyticsProperties,
	).catch(skillSaveFailure)

	// if another request made the Skill at the same moment, this save is refused. return the other request's Skill
	const otherSkillId = createTopicResult.status === "created" ? null : await loadSkillTopicId(findingId)
	return otherSkillId ? { status: "created", id: otherSkillId } : createTopicResult
}

// the id of the Skill Topic that follows the Finding's package
async function loadSkillTopicId(findingId: string): Promise<string | null> {
	const [skillTopic] = await loadSkillTopicsOfFindings([findingId])
	return skillTopic?.id ?? null
}

// the package that a Finding is about, and the page where its maker explains the release
type FindingPage = Omit<PackageFinding, "releaseNotesText"> &
	Pick<typeof resources.$inferSelect, "contentKey" | "snippet">

// returns null for a Finding about no package
async function loadFindingPage(findingId: string): Promise<FindingPage | null> {
	const [findingRow] = await db
		.select({
			packageKey: findings.packageKey,
			packageVersion: findings.packageVersion,
			pageUrl: resources.url,
			contentKey: resources.contentKey,
			snippet: resources.snippet,
		})
		.from(findings)
		.innerJoin(resources, eq(resources.id, findings.resourceId))
		.where(eq(findings.id, findingId))
	const { packageKey, packageVersion } = findingRow ?? {}
	return findingRow && packageKey && packageVersion ? { ...findingRow, packageKey, packageVersion } : null
}

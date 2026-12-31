// a guide job on a real database, with its owner, its public Topic and its package. the integration tests of the Skill
// jobs share it
import { db } from "@carlnotes/db"
import { packageSkills, skillExtractions, skillPublications } from "@carlnotes/db/schema/packageSkills"
import { spends } from "@carlnotes/db/schema/spends"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { eq, inArray } from "drizzle-orm"
import { currentWriterVersion, guideExtractionId, scheduleSkillGuide } from "./refreshSkillGuides"

// a guide job, its package, the public Topic that has the package, and the Topic's owner
type GuideJobFixture = { skillExtractionId: string; packageName: string; topicId: string; ownerId: string }

/**
 * Runs a test on a new owner, Topic, package and guide job, and deletes them after it. The package gets a name of its own
 * unless the test gives one.
 */
export async function runWithGuideJob(
	runTest: (fixture: GuideJobFixture) => Promise<void>,
	packageName = `lib-${crypto.randomUUID()}`,
): Promise<void> {
	const ownerId = crypto.randomUUID()
	const username = ownerId.slice(0, 10)
	try {
		await db.insert(users).values({
			id: ownerId,
			username,
			usernameNormalized: username,
			email: `${username}@example.invalid`,
			name: "Fixture",
		})

		// give the package to the Topic, and queue its guide as a save does
		const topicId = await insertSkillTopic({ ownerId, packageName })
		await db.insert(packageSkills).values({ name: packageName, slug: packageName, topicId })
		await db.transaction((transaction) => scheduleSkillGuide(transaction, topicId, packageName, 1))
		const skillExtractionId = guideExtractionId(packageName, await currentWriterVersion())
		await runTest({ skillExtractionId, packageName, topicId, ownerId })
	} finally {
		// the calls go with their job, and the spends stay behind a deleted Topic
		const ownedTopicIds = db.select({ id: topics.id }).from(topics).where(eq(topics.ownerId, ownerId))
		await db.delete(spends).where(inArray(spends.topicId, ownedTopicIds))
		await db.delete(skillExtractions).where(eq(skillExtractions.name, packageName))
		await db.delete(skillPublications).where(eq(skillPublications.name, packageName))
		await db.delete(packageSkills).where(eq(packageSkills.name, packageName))
		await db.delete(users).where(eq(users.id, ownerId))
	}
}

// the Topic's owner and the package that the Topic has
type InsertSkillTopicOptions = { ownerId: string; packageName: string }

/**
 * Inserts a public Topic that has a package and returns the Topic's id.
 */
export async function insertSkillTopic({ ownerId, packageName }: InsertSkillTopicOptions): Promise<string> {
	const [topic] = await db
		.insert(topics)
		.values({ ownerId, name: packageName, visibility: "public", packageSkill: { registry: "npm", name: packageName } })
		.returning({ id: topics.id })

	// the insert returns the new row's id
	if (!topic) {
		throw new Error("no Topic was inserted")
	}
	return topic.id
}

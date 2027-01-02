// the Skill that follows the package of a Finding: a condition for a query on Findings, and a read by the Findings' ids
import { GO_MAJOR_VERSION_PATTERN } from "@carlnotes/contracts/packageSkills"
import { and, type Column, desc, eq, exists, inArray, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { db } from "./index"
import { packageSkills } from "./schema/packageSkills"
import { findings } from "./schema/scans"
import { topics } from "./schema/topics"

// a Skill Topic, in a query that also reads the Topic of a Finding
const skillTopics = alias(topics, "skill_topics")
const isSkillTopicOfPackage = eq(skillTopics.id, packageSkills.topicId)

// whether a Finding is about the package of a Skill, by the rule of isSamePackage
const isPackageOfFinding = eq(
	toPackageKeyWithoutGoMajorVersion(packageSkills.name),
	toPackageKeyWithoutGoMajorVersion(findings.packageKey),
)

/**
 * The condition that a public Skill Topic follows the package that is stored with a Finding.
 */
export const hasPublicSkill = exists(
	db
		.select({ topicId: skillTopics.id })
		.from(packageSkills)
		.innerJoin(skillTopics, and(isSkillTopicOfPackage, eq(skillTopics.visibility, "public")))
		.where(isPackageOfFinding),
)

// returns the SQL of a package key without the major version of a Go module
function toPackageKeyWithoutGoMajorVersion(packageKeyColumn: Column): SQL<string> {
	return sql<string>`regexp_replace(${packageKeyColumn}, ${GO_MAJOR_VERSION_PATTERN}, '\\1\\2')`
}

/**
 * Loads the Skill Topic that follows the package of each Finding, public or not.
 * If two major versions of a Go module have a Skill, a public Skill comes first, then the Finding's own major version.
 */
// biome-ignore lint/nursery/useExplicitReturnType: the query builder owns its generated result type
export async function loadSkillTopicsOfFindings(findingIds: string[]) {
	return db
		.selectDistinctOn([findings.id], {
			findingId: findings.id,
			packageKey: packageSkills.name,
			id: skillTopics.id,
			name: skillTopics.name,
			ownerId: skillTopics.ownerId,
			visibility: skillTopics.visibility,
			imageHash: skillTopics.imageHash,
			topicKind: skillTopics.topicKind,
		})
		.from(findings)
		.innerJoin(packageSkills, isPackageOfFinding)
		.innerJoin(skillTopics, isSkillTopicOfPackage)
		.where(inArray(findings.id, findingIds))
		.orderBy(
			findings.id,
			desc(eq(skillTopics.visibility, "public")),
			desc(eq(packageSkills.name, findings.packageKey)),
			desc(packageSkills.name),
		)
}

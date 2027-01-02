// the response fields that say what kind of Topic something belongs to
import { topicKinds } from "./enums"
import { inspectionKindDisplay } from "./inspections"
import { packageSkill } from "./packageSkills"
import { displayEnum } from "./tolerantReads"

/**
 * The kind of a Topic, the inspection kind of an Inspection and the package of a Skill. An app that doesn't know a kind
 * reads it as unknown. An api that is older than a field leaves the field out.
 */
export const topicKindFields = {
	topicKind: displayEnum(topicKinds).optional(),
	inspectionKind: inspectionKindDisplay.nullable().optional(),
	packageSkill: packageSkill.nullable().optional(),
}

// the query filters for what a Topic's kind can do. packages/contracts/topicKinds.ts defines each kind
import { topicKinds } from "@carlnotes/contracts/enums"
import { INSPECTION_TOPIC_KINDS, isFixedTopicSetting, SCAN_TOPIC_KINDS } from "@carlnotes/contracts/topicKinds"
import { inArray } from "drizzle-orm"
import { topics } from "./schema/topics"

// a Topic of a kind that runs Scans of its Sources
export const scanTopicFilter = inArray(topics.topicKind, SCAN_TOPIC_KINDS)

// a Topic of a kind that runs Inspections of a repository
export const inspectionTopicFilter = inArray(topics.topicKind, INSPECTION_TOPIC_KINDS)

// a Topic of a kind whose Sources its editors choose
export const editableSourcesFilter = inArray(
	topics.topicKind,
	topicKinds.filter((topicKind) => !isFixedTopicSetting({ topicKind }, "sources")),
)

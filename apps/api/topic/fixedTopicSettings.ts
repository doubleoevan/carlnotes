// the refusal of an edit that changes a fixed setting of the Topic. packages/contracts/topicKinds.ts has the fixed
// settings of each kind of Topic and the text of the refusal
import {
	isFixedTopicSetting,
	type TopicKindFields,
	type TopicSettingName,
	toTopicKindDefinition,
} from "@carlnotes/contracts/topicKinds"
import type { ProposeTopicEditPayload, UpdateTopicPayload } from "@carlnotes/contracts/topicPayloads"
import { db } from "@carlnotes/db"
import { sources, type topics } from "@carlnotes/db/schema/topics"
import { and, eq, isNull } from "drizzle-orm"

// the refusal of an edit that changes a fixed setting, and its text
export type FixedSettingRejection = { status: "fixedSetting"; refusalText: string }

// the fixed settings that the edit form's save is checked for, apart from the package and the Sources. the form may
// change the week and the time zone of an Inspection's schedule
const COMPARED_SETTING_NAMES = ["prompt", "visibility", "frequency", "maxTopicFindings"] as const

/**
 * Returns the refusal of an edit if one of the changed settings is fixed on the Topic, or null.
 */
export function toFixedSettingRejection(
	topic: TopicKindFields,
	changedSettingNames: readonly TopicSettingName[],
): FixedSettingRejection | null {
	const { fixedSettings } = toTopicKindDefinition(topic)
	const isFixedSettingChanged = changedSettingNames.some((settingName) =>
		fixedSettings?.settingNames.includes(settingName),
	)
	return fixedSettings && isFixedSettingChanged
		? { status: "fixedSetting", refusalText: fixedSettings.editRefusal }
		: null
}

/**
 * Returns the names of the settings that an edit from the chat or an MCP tool includes. Each of them counts as changed.
 */
export function toChangedSettingNames({
	addSources = [],
	removeSourceIds = [],
	...topicFields
}: ProposeTopicEditPayload): TopicSettingName[] {
	const fieldNames = Object.entries(topicFields).flatMap(([fieldName, fieldValue]) =>
		fieldValue === undefined ? [] : [fieldName as TopicSettingName],
	)
	return addSources.length + removeSourceIds.length > 0 ? [...fieldNames, "sources"] : fieldNames
}

/**
 * Returns the refusal of the edit form's save if it changes a fixed setting of the Topic, or null. The form sends every
 * field, so a field equal to the Topic's is no change.
 */
export async function checkEditFormSettings(
	topic: typeof topics.$inferSelect,
	topicPayload: UpdateTopicPayload,
): Promise<FixedSettingRejection | null> {
	const changedSettingNames: TopicSettingName[] = COMPARED_SETTING_NAMES.filter(
		(settingName) => topicPayload[settingName] !== topic[settingName],
	)

	// only a deliberate change names the package. the Sources are read only if the kind fixes them
	if (topicPayload.packageSkill !== undefined) {
		changedSettingNames.push("packageSkill")
	}
	if (isFixedTopicSetting(topic, "sources") && (await isTopicSourceListChanged(topic.id, topicPayload.sources))) {
		changedSettingNames.push("sources")
	}
	return toFixedSettingRejection(topic, changedSettingNames)
}

// whether a save adds a Source or leaves out one of the Topic's Sources
async function isTopicSourceListChanged(
	topicId: string,
	payloadSources: UpdateTopicPayload["sources"],
): Promise<boolean> {
	const topicSourceRows = await db
		.select({ id: sources.id })
		.from(sources)
		.where(and(eq(sources.topicId, topicId), isNull(sources.personalSourcesIdentity)))

	// a Source without an id is new
	const keptTopicSourceIds = payloadSources.flatMap((payloadSource) =>
		"id" in payloadSource ? [payloadSource.id] : [],
	)
	return (
		keptTopicSourceIds.length < payloadSources.length ||
		keptTopicSourceIds.length !== topicSourceRows.length ||
		topicSourceRows.some((topicSourceRow) => !keptTopicSourceIds.includes(topicSourceRow.id))
	)
}

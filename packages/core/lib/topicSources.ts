import { DEFAULT_SOURCES, toCustomSourceOption, toDefaultSource, toSourceSummary } from "@carlnotes/contracts/sources"
import { isFixedTopicSetting, type TopicKindFields } from "@carlnotes/contracts/topicKinds"
import { MAX_TOPIC_SOURCES, type TopicDetails } from "@carlnotes/contracts/topics"
import type { AddedSource } from "../hooks/useTopicFields"

// a Topic's Sources with its kind
export type TopicWithSources = TopicKindFields & Pick<TopicDetails, "sources">

// both renderers use the same source identity, order, and status
export type TopicSourceRow = {
	id: string
	sourceKind: string
	summary: string
	isMuted: boolean
	screeningMessage: string | null
}

/**
 * Returns the heading over a Topic's Sources, with their count and limit unless code chooses the Sources.
 */
export function toTopicSourcesHeading(topic: TopicWithSources): string {
	return isFixedTopicSetting(topic, "sources") ? "Sources" : `Sources · ${topic.sources.length} of ${MAX_TOPIC_SOURCES}`
}

/**
 * Returns every default Source, switched on or off, and then the custom Sources.
 * If code chooses a Topic's Sources, returns only these Sources, each by its name.
 */
export function toTopicSourceRows(topic: TopicWithSources): TopicSourceRow[] {
	const { sources } = topic
	if (isFixedTopicSetting(topic, "sources")) {
		return sources.map((topicSource) => ({
			id: topicSource.id,
			sourceKind: topicSource.summary,
			summary: "",
			isMuted: false,
			screeningMessage: null,
		}))
	}

	// retain each default's position regardless of whether this Topic enables it
	const defaultKeys = new Set(sources.flatMap((source) => toDefaultSource(source.sourceKind)?.key ?? []))
	const defaults = DEFAULT_SOURCES.map((source) => ({
		id: source.key,
		sourceKind: source.label,
		summary: defaultKeys.has(source.key) ? source.summary : "off",
		isMuted: !defaultKeys.has(source.key),
		screeningMessage: null,
	}))
	const custom = sources
		.filter((source) => !toDefaultSource(source.sourceKind))
		.map((source) => ({
			id: source.id,
			sourceKind: source.sourceKind,
			summary: source.summary,
			isMuted: false,
			screeningMessage: toScreeningMessage(source),
		}))
	return [...defaults, ...custom]
}

/**
 * Describes pending or failed Source screening from the fields the API permits this reader to see.
 */
export function toScreeningMessage(source: { status: string; error: string | null }): string | null {
	if (source.status === "pending") {
		return "checking"
	}
	return source.status === "failed" ? (source.error ?? "failed") : null
}

/**
 * Describes a staged Source by its resolved name, configuration, or entered value.
 */
export function toStagedTopicSourceSummary(addedSource: AddedSource): string {
	if (addedSource.name) {
		return addedSource.name
	}
	// resolve the source's configuration before falling back to the entered value
	const option = toCustomSourceOption(addedSource.optionKey)
	const config = option?.toConfig(addedSource.value)
	return (option && config && toSourceSummary(option.sourceKind, config)) || addedSource.value
}

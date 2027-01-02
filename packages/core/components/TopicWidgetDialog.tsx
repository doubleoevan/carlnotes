import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import {
	TOPIC_WIDGET_THEMES,
	type TopicWidgetTheme,
	toTopicWidgetPath,
	toTopicWidgetTitle,
} from "@carlnotes/contracts/topicWidgets"
import { type ComponentType, useState } from "react"
import {
	TOPIC_WIDGET_FORMATS,
	type TopicWidgetFormat,
	type TopicWidgetSubject,
	toTopicWidgetFormats,
} from "../lib/topicWidget"
import { CopyFormatsDialog, type CopyFormatsDialogElements, FormatTabs } from "./CopyFormatsDialog"

/**
 * The copy dialog's elements and the frame each app draws the live widget in, from its path on this app's origin.
 */
export type TopicWidgetDialogElements = CopyFormatsDialogElements & {
	Preview: ComponentType<{ path: string; title: string }>
}

/**
 * The topic widget's copy dialog: the theme, the live widget in that theme, and the formats, each written for that
 * theme. It opens on Auto and HTML unless a story names another theme or format.
 */
export function TopicWidgetDialog({
	topic,
	initialTheme = "Auto",
	initialFormat,
	elements,
	onClose,
}: {
	topic: TopicWidgetSubject
	initialTheme?: TopicWidgetTheme
	initialFormat?: TopicWidgetFormat
	elements: TopicWidgetDialogElements
	onClose: () => void
}) {
	const [theme, setTheme] = useState<TopicWidgetTheme>(initialTheme)
	const { Preview } = elements
	return (
		<CopyFormatsDialog
			copyEvent="visit_topic_widget_copied"
			title={toTopicKindDefinition(topic).widgetTitle}
			description={`Put ${topic.name} on your site. Carl keeps it fresh after every brew.`}
			formatLabel="Format"
			formatNames={TOPIC_WIDGET_FORMATS}
			initialFormat={initialFormat}
			formats={toTopicWidgetFormats(topic, theme)}
			elements={elements}
			onClose={onClose}
		>
			<FormatTabs
				label="Theme"
				names={TOPIC_WIDGET_THEMES}
				selectedName={theme}
				elements={elements}
				onSelect={setTheme}
			/>
			<Preview path={toTopicWidgetPath(topic.id, theme)} title={toTopicWidgetTitle(topic.name)} />
		</CopyFormatsDialog>
	)
}

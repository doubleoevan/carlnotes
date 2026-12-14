// the Fix Prompt dialog's words and rules, the same on the web and in the app: its copy and tabs, the dialog's state,
// the formats offered, and a format's text. the export dialog's copy, state, count line, and file name follow
import {
	type FixPrompt,
	type FixPromptExport,
	type FixPromptFormat,
	fixPromptFormats,
} from "@carlnotes/contracts/fixPrompts"
import { toTopicSlug } from "@carlnotes/contracts/seo"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { DashboardChoice } from "./dashboardCharts"

// the dialog's words
export const FIX_PROMPT_COPY = {
	buttonLabel: "Fix prompt",
	title: "Fix prompt",
	description: "Copy instructions for your coding agent. For a migration, review the plan before any edits.",
	tabsLabel: "Fix prompt views",
	loadingLine: "Reading this issue's fix prompt…",
	unreadableLine: "Carl couldn't read this fix prompt. Close it and try again.",
	formatLabel: "Format",
	textLabel: "Fix prompt text",
	agentLabel: "The agent",
	copyAction: "Copy",
	copiedAction: "Copied",
} as const

// one tab of the dialog's tab row
export type FixPromptDialogTab = { value: string; label: string }

// the tab the Fix Prompt's own parts are on
export const FIX_PROMPT_TAB_VALUE = "prompt"

// the dialog's tabs, Prompt alone, so a later tab is one more entry
export const FIX_PROMPT_DIALOG_TABS: FixPromptDialogTab[] = [{ value: FIX_PROMPT_TAB_VALUE, label: "Prompt" }]

// the dialog's state: the read under way, a read that failed, or the Fix Prompt. a story opens the dialog in any of them
export type FixPromptDialogState =
	| { status: "loading" }
	| { status: "unreadable" }
	| { status: "ready"; fixPrompt: FixPrompt }

// a dialog before its read returns, the Fix Prompt's or the export's
export const LOADING_FIX_PROMPT_DIALOG = { status: "loading" } as const

// each format's name in the format choice
const FORMAT_LABELS: Record<FixPromptFormat, string> = {
	agentPrompt: "Agent prompt",
	githubIssue: "GitHub issue text",
}

/**
 * Returns the formats a Fix Prompt offers, in its order, leaving out a format this release does not know.
 */
export function toFixPromptFormatChoices({ formats }: FixPrompt): DashboardChoice<FixPromptFormat>[] {
	return formats.flatMap(({ format }) =>
		fixPromptFormats.includes(format as FixPromptFormat)
			? [{ value: format as FixPromptFormat, label: FORMAT_LABELS[format as FixPromptFormat] }]
			: [],
	)
}

/**
 * Returns a Fix Prompt's text in a format, the text the copy control copies, or an empty text for a format it does not
 * offer.
 */
export function toFixPromptText(fixPrompt: FixPrompt, format: FixPromptFormat): string {
	return fixPrompt.formats.find((formatText) => formatText.format === format)?.text ?? ""
}

// the export dialog's words. the web downloads the prompt's file, and the app shares its text
export const FIX_PROMPT_EXPORT_COPY = {
	buttonLabel: "Export prompt",
	title: "Export prompt",
	description: "Give your coding agent one prompt to work through the exported issues in order.",
	loadingLine: "Reading the issues for this prompt…",
	unreadableLine: "Carl couldn't read this prompt. Close it and try again.",
	emptyLine: "No open issues to export.",
	textLabel: "Export prompt text",
	downloadAction: "Download",
	shareAction: "Share",
} as const

// the export dialog's state: the read under way, a read that failed, or the export. a story opens it in any of them
export type FixPromptExportDialogState =
	| { status: "loading" }
	| { status: "unreadable" }
	| { status: "ready"; fixPromptExport: FixPromptExport }

/**
 * Returns the export's count of fix groups as its line, which says issues, as "148 issues".
 */
export function toFixPromptExportCountLine(fixGroupCount: number): string {
	return toCountLabel(fixGroupCount, "issue")
}

/**
 * Returns the export's file name, the Topic's slug before "-fix-prompt.md", or "inspection" for a name with no letter or
 * digit.
 */
export function toFixPromptExportFileName(topicName: string): string {
	return `${toTopicSlug(topicName) || "inspection"}-fix-prompt.md`
}

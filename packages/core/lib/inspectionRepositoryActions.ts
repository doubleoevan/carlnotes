// an inspection Topic's actions, the same on the web and in the app: the words of the Inspect button, its running label
// and stop, Check again, and the line of each pause, failure, and refusal
import type { UnknownCase } from "@carlnotes/contracts/enums"
import type {
	InspectionRepositoryModulesRefusal,
	InspectionRepositoryModulesRefusalResponse,
	InspectionRepositoryModulesResponse,
} from "@carlnotes/contracts/inspectionRepositories"
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	type InspectionFailureReason,
	type InspectionPauseReason,
	type InspectionStartRefusalResponse,
	type RepositoryModule,
	toMegabyteText,
} from "@carlnotes/contracts/inspections"
import { toInspectionRefusalLine } from "./newInspection"

// the words of the Inspect button, its running label and stop, the workspace picker, and the actions under the header
export const REPOSITORY_ACTIONS_COPY = {
	inspect: "Inspect",
	runningLabel: "Carl is Inspecting…",
	stopLabel: "Stop this inspection",
	recheckInspectionRepository: "Check again",
	stillPausedLine: "Still paused.",
	clearedLine: "The repository is back. Inspections run again.",
	editInspection: "Edit inspection",
	wholeRepositoryLine: "Whole repository",
	failedLine: "That didn't go through. Try again.",
} as const

// why an Inspection Repository is paused, as its editors read it
const PAUSE_LINES: Record<InspectionPauseReason | UnknownCase, string> = {
	archived: "Inspections are paused because this repository is archived on GitHub.",
	unavailable: "Inspections are paused because this repository is private or was deleted.",
	oversized: "Choose Check again to read what fits. Workspaces are optional.",
	unknown: "Inspections of this repository are paused.",
}

/**
 * Returns why an Inspection Repository is paused, with "is private or was deleted" for `unavailable`.
 */
export function toPauseLine(pauseReason: InspectionPauseReason | UnknownCase): string {
	return PAUSE_LINES[pauseReason]
}

// what a failed Inspection says to the Topic's editors. the admin's recording pause reads as a plain failure, and the
// line of every reason the next Inspection may clear says that it will try again
const TRY_AGAIN_LINE = "The last inspection failed. The next scheduled inspection will try again."
const FAILURE_LINES: Record<InspectionFailureReason | UnknownCase, string> = {
	archived: "The last inspection failed because this repository is archived on GitHub.",
	unavailable: "The last inspection failed because this repository is private or was deleted.",
	oversized: `The last inspection failed because what this repository picks is over ${toMegabyteText(INSPECTION_SIZE_LIMIT_BYTES)}.`,
	archiveTooLarge: "Carl couldn’t read the repository archive. Try again or choose workspaces.",
	reservationRejected: "The last inspection failed because this month's budget couldn't cover it.",
	recordingPaused: TRY_AGAIN_LINE,
	workflowStartFailed: TRY_AGAIN_LINE,
	reaped: TRY_AGAIN_LINE,
	topicDeleted: TRY_AGAIN_LINE,
	stopped: "The last inspection was stopped before it finished.",
	error: TRY_AGAIN_LINE,
	unknown: TRY_AGAIN_LINE,
}

/**
 * Returns what a failed Inspection says to the Topic's editors, with `recordingPaused` worded as a plain failure.
 */
export function toFailureLine(failureReason: InspectionFailureReason | UnknownCase): string {
	return FAILURE_LINES[failureReason]
}

// the start's own refusals. the rest read as the create's
const START_REFUSAL_LINES = {
	unchanged: "Nothing changed on GitHub since the last inspection, so there's nothing new to inspect.",
	repositoryPaused: "Inspections of this repository are paused. Check it again first.",
}

/**
 * Returns the line a refused Inspect shows. An admin's pause reads as paused, and a short budget names the cents
 * short.
 */
export function toInspectionStartRefusalLine({ refusal, shortCents }: InspectionStartRefusalResponse): string {
	// the start's own refusal, or the line the create shows for the same refusal
	if (refusal === "unchanged" || refusal === "repositoryPaused") {
		return START_REFUSAL_LINES[refusal]
	}
	return toInspectionRefusalLine({ refusal, shortCents })
}

/**
 * Returns what the Inspect dialog says if its estimate fails: the paused line if the repository is paused, because Check
 * again has to clear the pause first, and the access line if not.
 */
export function toInspectionEstimateFailedLine(pauseReason: string | null | undefined): string {
	return pauseReason
		? START_REFUSAL_LINES.repositoryPaused
		: "Couldn’t estimate this inspection. Check repository access and try again."
}

// a refused read or save of the modules
const MODULES_REFUSAL_LINES: Record<InspectionRepositoryModulesRefusal | UnknownCase, string> = {
	archived: "This repository is archived on GitHub, so its workspaces can't be read.",
	unavailable: "This repository is private or was deleted, so its workspaces can't be read.",
	overTreeLimit: toInspectionRefusalLine({ refusal: "overTreeLimit" }),
	unknownModulePath: "A picked workspace is no longer in the repository. Open the picker again.",
	overSizeLimit: "Carl reads what fits. You can choose workspaces to narrow the read.",
	unknown: "Carl couldn't read this repository's workspaces. Try again.",
}

/**
 * Returns the line a refused read or save of the modules shows.
 */
export function toModulesRefusalLine(refusal: InspectionRepositoryModulesRefusal | UnknownCase): string {
	return MODULES_REFUSAL_LINES[refusal]
}

/**
 * Returns the module picker's read as the picker shows it: the modules, the saved pick, none for the whole repository,
 * the whole repository's measured size if that is what is saved, the line of a refused read, and whether a pick may be
 * saved. A refused read keeps the modules it came with, and a read under way has none.
 */
export function toModulesPicker(
	modulesRead: InspectionRepositoryModulesResponse | InspectionRepositoryModulesRefusalResponse | undefined,
): {
	modules: RepositoryModule[]
	savedPaths: string[]
	wholeRepositoryBytes: number | null
	omittedFileCount?: number
	refusalLine: string | null
	isSavable: boolean
} {
	// a read under way, or a refused one
	if (!modulesRead || "refusal" in modulesRead) {
		return {
			modules: modulesRead?.modules ?? [],
			savedPaths: [],
			wholeRepositoryBytes: null,
			refusalLine: modulesRead ? toModulesRefusalLine(modulesRead.refusal) : null,
			isSavable: false,
		}
	}

	// the saved pick, where none saves the whole repository, whose size the read measured
	const { modules, modulePaths, inspectableBytes } = modulesRead
	return {
		modules,
		savedPaths: modulePaths ?? [],
		wholeRepositoryBytes: modulePaths === null ? inspectableBytes : null,
		...(modulesRead.omittedFileCount ? { omittedFileCount: modulesRead.omittedFileCount } : {}),
		refusalLine: null,
		isSavable: true,
	}
}

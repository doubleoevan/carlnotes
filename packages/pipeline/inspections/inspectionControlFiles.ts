// the files that limit a repository's model calls, workers and deployments. a lead about such a limit is judged beside
// all of them, because no import leads from the code to a setting
import { isPerformanceControlSubject, type performanceControlSubjects } from "@carlnotes/contracts/inspections"
import type { LinkedFilesJudgment } from "./inspectionLeadWindow"
import { isPerformanceControlPath, SETTINGS_PATH_PATTERN } from "./inspectionStaticChecks"

type ControlSubject = (typeof performanceControlSubjects)[number]
type ControlFilesOptions = {
	files: LinkedFilesJudgment["files"]
	// each file's text as a judge can see it
	fileTexts: ReadonlyMap<string, string>
}

// the files of one read never change, so each subject's control files are searched once
const controlPathsByRead = new WeakMap<ControlFilesOptions["files"], Map<ControlSubject, Set<string>>>()

/**
 * Returns the paths of every mapped file that sets a limit for the subject.
 */
export function listControlPaths(subject: ControlSubject, { files, fileTexts }: ControlFilesOptions): Set<string> {
	const controlPathsBySubject = controlPathsByRead.getOrInsertComputed(files, () => new Map())
	return controlPathsBySubject.getOrInsertComputed(subject, () => {
		const controlFiles = [...files.values()].filter(({ path, performanceControls, watchedQueues, jobs }) => {
			const fileText = fileTexts.get(path)
			// check the mapped subjects and the same control paths that the finder permits
			return (
				fileText !== undefined &&
				(performanceControls?.includes(subject) ||
					isPerformanceControlPath(path, subject, fileText) ||
					(subject === "capacityAndDeploys" &&
						(watchedQueues !== undefined || jobs.length > 0 || SETTINGS_PATH_PATTERN.test(path))))
			)
		})

		// keep their paths
		return new Set(controlFiles.map(({ path }) => path))
	})
}

/**
 * Adds rollout targets and inherited limits to the files that a request shows, even if configuration files have no code
 * edges.
 */
export function addControlSites(
	{ group, options, files }: LinkedFilesJudgment,
	visible: Map<string, string>,
	addLocation: (path: string, line: number) => void,
): void {
	// list the control files of each subject in the request
	const subjects = [...new Set(group.map((lead) => lead.subject))].filter(isPerformanceControlSubject)
	const controlPaths = new Set(
		subjects.flatMap((subject) => [...listControlPaths(subject, { files, fileTexts: options.modelFiles })]),
	)

	// keep the order of the visible files
	for (const path of visible.keys()) {
		if (controlPaths.has(path)) {
			addLocation(path, files.get(path)?.jobs[0] ?? 1)
		}
	}
}

// say in a Fix Prompt what is not known about the language version that a release and a project need
import { toCodeLabel } from "./fixPromptLabels"

type RuntimeVersionNoteOptions = {
	// such as PHP or Ruby
	runtimeName: string
	releaseVersion: string
	// the versions that the release allows, or undefined if it names none
	releaseRequirement: string | undefined
	// the version that the project runs on, or undefined if it names none
	projectVersion: string | undefined
}

/**
 * Names the side of a release and its project that gives no language version. Returns an empty text if both give one,
 * because a release that does not allow the project's version is no candidate.
 */
export function toRuntimeVersionNote({
	runtimeName,
	releaseVersion,
	releaseRequirement,
	projectVersion,
}: RuntimeVersionNoteOptions): string {
	if (!releaseRequirement) {
		const projectNote = projectVersion
			? `Confirm that it runs on ${runtimeName} ${projectVersion}.`
			: "This project names none either."
		return `${releaseVersion} names no ${runtimeName} version. ${projectNote}`
	}

	// name what the release needs if the project's version is not known
	return projectVersion
		? ""
		: `${releaseVersion} needs ${runtimeName} ${toCodeLabel(releaseRequirement)}, and this project names no ${runtimeName} version.`
}

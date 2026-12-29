import { posix } from "node:path"
import type { Judgment } from "./inspectionLeadWindow"
import { SETTINGS_PATH_PATTERN } from "./inspectionStaticChecks"

// Resolve the nearest visible path. Avoid guessing between unrelated scripts with the same name.
function launchPath(
	commandFile: string,
	scriptName: string,
	visible: ReadonlyMap<string, string>,
	pathsByName: Map<string, string[]>,
): string | undefined {
	const relativePath = posix.join(posix.dirname(commandFile), scriptName)
	if (visible.has(relativePath)) {
		return relativePath
	}
	if (visible.has(scriptName)) {
		return scriptName
	}
	// Accept a basename in another directory only if it identifies a unique script.
	const matches = pathsByName.get(scriptName)
	return matches?.length === 1 ? matches[0] : undefined
}

// Resolve launch commands against the visible tree without executing or loading a config file.
export function addDeploymentSources(
	{ group, files }: Pick<Judgment, "group" | "files">,
	visible: Map<string, string>,
	addLocation: (path: string, line: number) => void,
) {
	if (!group.some((lead) => lead.findingType === "deployInterruptsLongWork" && SETTINGS_PATH_PATTERN.test(lead.path))) {
		return
	}
	// Index only unambiguous scripts by name. Prefer explicit relative paths.
	const pathsByName = Map.groupBy([...visible.keys()], (name) => posix.basename(name))
	for (const [path, text] of visible) {
		if (!SETTINGS_PATH_PATTERN.test(path) || !files.has(path)) {
			continue
		}
		// Scan launch fields without running the commands.
		for (const line of text.split("\n")) {
			if (!/^\s*(?:-\s*)?(?:command|args|entrypoint|exec|script)\s*[:=]/i.test(line)) {
				continue
			}
			const commandWords = new Set(line.match(/[\w./$-]+/g))
			addCommand(path, commandWords)
		}
	}
	// Connect a named entry file only when the command identifies its path.
	function addCommand(path: string, commandWords: Set<string>): void {
		for (const scriptName of [...commandWords].filter((name) => /\.\w+$/.test(name))) {
			const scriptPath = launchPath(path, scriptName, visible, pathsByName)
			const entryFile = scriptPath && files.get(scriptPath)
			if (!entryFile) {
				continue
			}

			// Send the launcher and only the directly imported implementations named by the command.
			addLocation(entryFile.path, 1)
			for (const target of entryFile.references) {
				// Locate the named implementation at its declaration.
				const implementation = files.get(target)?.symbols.find((symbol) => commandWords.has(symbol.name))
				if (implementation) {
					addLocation(target, implementation.line)
				}
			}
		}
	}
}

import { lstatSync, readFileSync, realpathSync } from "node:fs"
import { sep } from "node:path"
import { COMMENT_GROUP_LIMIT, commentViolations } from "./commentGroups"

// accept explicit paths or a NUL-delimited list from Git
const commandArguments = Bun.argv.slice(2)
const inputFilePaths = commandArguments[0] === "--stdin" ? readFileSync(0, "utf8").split("\0") : commandArguments
const checkoutPathPrefix = realpathSync(".") + sep
let checkedFileCount = 0
for (const sourceFilePath of new Set(inputFilePaths)) {
	if (!sourceFilePath.endsWith(".ts")) {
		continue
	}

	try {
		// skip deleted paths and refuse links, devices and files outside the checkout
		const fileStatus = lstatSync(sourceFilePath, { throwIfNoEntry: false })
		if (!fileStatus) {
			continue
		}
		if (!fileStatus.isFile() || !realpathSync(sourceFilePath).startsWith(checkoutPathPrefix)) {
			throw new Error("expected a regular file inside the checkout")
		}

		// count every file that the check reads
		checkedFileCount++
		const commentGroupViolations = commentViolations(readFileSync(sourceFilePath, "utf8"))
		if (!commentGroupViolations.length) {
			continue
		}
		// print the file once even if several groups exceed the limit
		const longestRunLineCount = Math.max(...commentGroupViolations.map((groupViolation) => groupViolation.lineCount))
		console.error(
			`comment-groups: ${sourceFilePath} has ${longestRunLineCount} consecutive uncommented lines (limit ${COMMENT_GROUP_LIMIT}). Add a single-line // comment above each logical group.`,
		)
		process.exitCode = 2
	} catch (checkError) {
		// surface read and parse failures alongside other diagnostics
		console.error(`comment-groups: ${sourceFilePath}: ${String(checkError)}`)
		process.exitCode = 2
	}
}

// reject empty full scans and report their coverage
if (commandArguments[1] === "--report") {
	if (checkedFileCount === 0) {
		throw new Error("comment-groups: empty repository scan")
	}
	console.log(`comment-groups: checked ${checkedFileCount} TypeScript files`)
}

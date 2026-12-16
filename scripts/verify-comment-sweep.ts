import { readFileSync } from "node:fs"
import { parseCommentSource } from "./commentGroups"

// bind the review to the complete set reported by the original shell check
const SWEEP_BASE = "efb30eb860dac0120e8d9ead81a5b55faf4a9ba8"
const INVENTORY_HASH = "3c1a0d78f0fbf9884181f7ee3ed5d66695493f9a2eaa335913bcc7cddc30bf7e"
const RENDERER_PATH = "packages/pipeline/topicVideo/renderVideoScene.ts"
const RENDERER_COMPATIBILITY_LINE =
	'\t\tfileHash === "658740eb2e6635285c93208d8ca89c97c0cdd7d8fd5940e756710f2e74637290" ||\n'
const typescriptCompiler = new Bun.Transpiler({ loader: "ts", target: "bun" })

if (import.meta.main) {
	// verify the whole inventory unless the caller requests one package
	const [, , inventoryPath, packagePath] = Bun.argv
	if (!inventoryPath) {
		throw new Error("Expected the sweep inventory path")
	}

	// select every path in the requested batch
	const sourcePaths = readSweepPaths(readFileSync(inventoryPath, "utf8")).filter(
		(sourcePath) => !packagePath || sourcePath.startsWith(`${packagePath}/`),
	)
	if (!sourcePaths.length) {
		throw new Error(`No baseline paths in ${packagePath}`)
	}

	// compile the before and after sources independently, including any unchanged files
	let editedFileCount = 0
	let totalAddedCommentCount = 0
	for (const sourcePath of sourcePaths) {
		try {
			// fail if either side of the comparison is missing
			const gitShowResult = Bun.spawnSync(["git", "show", `${SWEEP_BASE}:${sourcePath}`])
			if (gitShowResult.exitCode !== 0) {
				throw new Error(gitShowResult.stderr.toString())
			}
			// verify the renderer compatibility entry separately from the comment sweep
			const verifySource = sourcePath === RENDERER_PATH ? verifyRendererEdits : verifyCommentEdits
			const addedCommentCount = verifySource({
				originalSource: gitShowResult.stdout.toString(),
				editedSource: readFileSync(sourcePath, "utf8"),
			})
			totalAddedCommentCount += addedCommentCount
			if (addedCommentCount > 0) {
				editedFileCount++
			}
		} catch (verificationError) {
			// identify the first file that failed verification
			throw new Error(`${sourcePath}: ${String(verificationError)}`, { cause: verificationError })
		}
	}
	// summarize verification across the selected files
	if (sourcePaths.includes(RENDERER_PATH)) {
		console.log("Verified one renderer compatibility entry separately from the comment comparisons")
	}
	console.log(
		`Verified ${sourcePaths.length} identical comment-only compilations, ${editedFileCount} edited files, ${totalAddedCommentCount} new comments`,
	)
}

/** Verifies that the inventory still covers the original failures. */
export function readSweepPaths(inventory: string): string[] {
	if (new Bun.CryptoHasher("sha256").update(inventory).digest("hex") !== INVENTORY_HASH) {
		throw new Error("Incomplete or changed sweep inventory")
	}
	return inventory.trimEnd().split("\n")
}

interface VerifyCommentEditsOptions {
	originalSource: string
	editedSource: string
}

/** Checks the renderer with and without the one approved build fingerprint. */
export function verifyRendererEdits({ originalSource, editedSource }: VerifyCommentEditsOptions): number {
	// require the approved condition immediately before the existing compatibility entries
	const firstEntryComment = "\t\t// Resolving Tech Stack imports also leaves the renderer unchanged.\n"
	const approvedEntry = RENDERER_COMPATIBILITY_LINE + firstEntryComment
	if (!originalSource.includes(firstEntryComment) || !editedSource.includes(approvedEntry)) {
		throw new Error("Missing or misplaced renderer compatibility entry")
	}

	// compare the shipped code against the baseline with exactly one condition added
	verifyCommentEdits({ originalSource: originalSource.replace(firstEntryComment, approvedEntry), editedSource })
	// compare the comment sweep against the unmodified baseline as well
	return verifyCommentEdits({ originalSource, editedSource: editedSource.replace(approvedEntry, firstEntryComment) })
}

/** Verifies each added line and compares emitted JavaScript without comments or source maps. */
export function verifyCommentEdits({ originalSource, editedSource }: VerifyCommentEditsOptions): number {
	// distinguish actual line comments from text inside a template or block comment
	const syntax = parseCommentSource(editedSource)
	const lineCommentNumbers = new Set(
		syntax.comments?.filter((comment) => comment.type === "CommentLine").map((comment) => comment.loc?.start.line),
	)
	const originalLines = originalSource.split("\n")
	// match the original lines in order
	let originalLineIndex = 0
	let addedCommentCount = 0
	for (const [editedLineIndex, editedSourceLine] of editedSource.split("\n").entries()) {
		// require every original byte in order, including whitespace and line endings
		if (editedSourceLine === originalLines[originalLineIndex]) {
			originalLineIndex++
			continue
		}

		// allow only ordinary comments and reject compiler and lint instructions
		if (
			!lineCommentNumbers.has(editedLineIndex + 1) ||
			!/^\s*\/\/ [a-z]/.test(editedSourceLine) ||
			/\b(?:biome-ignore|eslint-disable|prettier-ignore|istanbul ignore|c8 ignore)\b|@ts-/.test(editedSourceLine)
		) {
			throw new Error(`Unexpected edit at line ${editedLineIndex + 1}`)
		}
		// count each verified comment
		addedCommentCount++
	}

	// check both original line coverage and the output of Bun's TypeScript compiler
	if (originalLineIndex !== originalLines.length) {
		throw new Error("Missing original lines")
	}
	if (typescriptCompiler.transformSync(originalSource) !== typescriptCompiler.transformSync(editedSource)) {
		throw new Error("Compiled output changed")
	}
	return addedCommentCount
}

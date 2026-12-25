import { toChunks } from "@carlnotes/contracts/arrays"
import { db } from "@carlnotes/db"
import { inspectionSteps as steps } from "@carlnotes/db/schema/inspections"
import { and, eq, like } from "drizzle-orm"
import { splitDesignerFiles } from "./dotnetTreeRules"
import type { InspectionCommit, PinnedInspectionRow } from "./pinnedInspection"

type InspectionCommitPage = { entries: [string, string][]; tree: InspectionCommit["treeEntries"] }

/** Keeps selected evidence in encrypted pages for downstream reads. */
export async function saveInspectionCommitPages(pinned: PinnedInspectionRow, commit: InspectionCommit): Promise<void> {
	// pack whole files and bound each statement independently
	const { inspectionId, topicId } = pinned
	const commitPages: InspectionCommitPage[] = []
	let fileEntries: InspectionCommitPage["entries"] = []
	let pageBytes = 0
	// split source text into encrypted pages.
	for (const entry of [...commit.snapshotFiles, ...(commit.designerFiles ?? [])]) {
		if (pageBytes >= 512_000) {
			commitPages.push({ entries: fileEntries, tree: [] })
			pageBytes = 0
			fileEntries = []
		}
		// keep each file intact when starting a new page.
		fileEntries.push(entry)
		pageBytes += Buffer.byteLength(entry[1])
	}
	commitPages.push({ entries: fileEntries, tree: [] })
	// Page the tree independently of file contents.
	for (let offset = 0; offset < commit.treeEntries.length; offset += 1000) {
		commitPages.push({ entries: [], tree: commit.treeEntries.slice(offset, offset + 1000) })
	}

	// bound each encrypted insert and commit the whole selection together
	const pageRows = commitPages.map((payload, index) => ({
		inspectionId,
		topicId,
		stepKey: `page:${String(index).padStart(6, "0")}`,
		revision: 0,
		payload,
	}))
	await db.transaction(async (transaction) => {
		for (const pageBatch of toChunks(pageRows, 8)) {
			await transaction.insert(steps).values(pageBatch).onConflictDoNothing()
		}
	})
}

/** Returns the pinned selection without reading the repository or any object. */
export async function readInspectionCommitPages({
	inspectionId,
	topicId,
}: Pick<PinnedInspectionRow, "inspectionId" | "topicId">): Promise<InspectionCommit | null> {
	// preserve order across pages
	const storedFiles = new Map<string, string>()
	const treeEntries: InspectionCommit["treeEntries"] = []
	let offset = 0
	// read a bounded number of pages in stable order.
	for (;;) {
		const storedPages = await db
			.select({ data: steps.payload })
			.from(steps)
			.where(and(eq(steps.inspectionId, inspectionId), eq(steps.topicId, topicId), like(steps.stepKey, "page:%")))
			.orderBy(steps.stepKey)
			.limit(8)
			.offset(offset)
		// restore the selected files and their pinned tree.
		for (const pageRow of storedPages) {
			const page = pageRow.data as InspectionCommitPage
			for (const [path, contents] of page.entries) {
				storedFiles.set(path, contents)
			}
			treeEntries.push(...page.tree)
		}
		// stop at the last available page.
		offset += storedPages.length
		if (storedPages.length < 8) {
			break
		}
	}
	return offset ? { ...splitDesignerFiles(storedFiles), treeEntries } : null
}

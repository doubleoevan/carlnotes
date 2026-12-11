// an inspection podcast episode's visuals, which its publish stores in `episodes.inspection_visuals` and its topic
// video draws: each chapter's D2 texts, its highlights and motion, a finding chapter's code lines and fix sketch. no
// route returns them, and a render or a rebuild reads them with no snapshot and no model call
import { type InspectionChapterKind, inspectionChapterKinds } from "@carlnotes/contracts/payloads"
import { z } from "zod"
import type { InspectionArchitecture } from "../inspections/readInspectionArchitecture"
import { type InspectionGraph, toInspectionDiagramD2Text } from "./inspectionDiagrams"
import type { InspectionSourceLines } from "./inspectionSourceLines"

// how a finding chapter's narration moves: a request flow, a repeated call, or neither
export const inspectionChapterMotions = ["flow", "repeat", "none"] as const
type InspectionChapterMotion = (typeof inspectionChapterMotions)[number]

// one edge between two components, by name
const inspectionVisualEdge = z.object({ from: z.string(), to: z.string() })

// what a chapter lights on the map: component names and edges
const inspectionChapterHighlight = z.object({
	nodeNames: z.array(z.string()),
	edges: z.array(inspectionVisualEdge),
})
type InspectionChapterHighlight = z.infer<typeof inspectionChapterHighlight>

// one chapter's visuals in its published position. the architecture chapter's D2 texts show the map's groups one more
// at a time, and a finding chapter's are its highlighted slice and then the plain map
const inspectionChapterVisual = z.object({
	chapterKind: z.enum(inspectionChapterKinds),
	title: z.string(),
	inspectionFindingId: z.string().nullable(),
	d2Texts: z.array(z.string()),
	highlight: inspectionChapterHighlight,
	motion: z.enum(inspectionChapterMotions),
	// a finding chapter's file, the lines its code still shows, and its fix sketch
	filePath: z.string().nullable(),
	// Older episodes stored the excerpt without the finding’s focus line.
	codeLines: z
		.object({
			startLine: z.number(),
			focusSourceLine: z.number().int().positive().optional(),
			lines: z.array(z.string()),
		})
		.nullable(),
	fixSketch: z.string().nullable(),
})
export type InspectionChapterVisual = z.infer<typeof inspectionChapterVisual>

// the stored visuals of every published chapter, in the chapters' order
export const inspectionVisuals = z.object({ chapters: z.array(inspectionChapterVisual) })
export type InspectionVisuals = z.infer<typeof inspectionVisuals>

// what a finding chapter's segment writer returned for its picture: the highlight and the motion
export type InspectionFindingHighlight = InspectionChapterHighlight & { motion: InspectionChapterMotion }

// one Inspection Finding's file, the lines its code still shows, null if the snapshot lacks the file, and its sketch
export type InspectionFindingStill = {
	filePath: string
	codeLines: InspectionSourceLines | null
	fixSketch: string | null
}

// a published chapter as its visuals read it
type VisualChapter = { chapterKind: InspectionChapterKind; title: string; inspectionFindingId?: string }

// the architecture graph, the published chapters in order, and each Inspection Finding's highlight and still by id
export type ToInspectionVisualsOptions = {
	hostForScope?: boolean
	graph: InspectionGraph
	chapters: VisualChapter[]
	findingHighlights: Record<string, InspectionFindingHighlight>
	findingStills: Record<string, InspectionFindingStill>
}

// a chapter that lights nothing and does not move
const NO_HIGHLIGHT: InspectionFindingHighlight = { nodeNames: [], edges: [], motion: "none" }

/**
 * Returns the architecture read as the graph the diagrams draw: its components as nodes, its edges, and its groups.
 */
export function toInspectionGraph(architecture: InspectionArchitecture): InspectionGraph {
	return {
		nodes: architecture.components.map((component) => ({ name: component.name })),
		edges: architecture.edges.map(({ from, to }) => ({ from, to })),
		groups: architecture.groups.map((group) => ({ name: group.name, nodeNames: group.componentNames })),
	}
}

/**
 * Returns the visuals of each published chapter in order, from the graph, the highlights, and the stills.
 */
export function toInspectionVisuals({
	hostForScope,
	graph,
	chapters,
	findingHighlights,
	findingStills,
}: ToInspectionVisualsOptions): InspectionVisuals {
	// each chapter's D2 texts, highlight, motion, and a finding chapter's still
	return {
		chapters: chapters.map(({ chapterKind, title, inspectionFindingId }) => {
			// A scope update has no code location to illustrate.
			if (hostForScope && chapterKind === "architecture") {
				return {
					chapterKind,
					title,
					inspectionFindingId: null,
					d2Texts: [],
					highlight: { nodeNames: [], edges: [] },
					motion: "none" as const,
					filePath: null,
					codeLines: null,
					fixSketch: null,
				}
			}
			// a finding chapter's own highlight and still, and none for the architecture chapter
			const findingHighlight = (inspectionFindingId && findingHighlights[inspectionFindingId]) || NO_HIGHLIGHT
			const findingStill = inspectionFindingId ? findingStills[inspectionFindingId] : undefined
			const highlight = toChapterHighlight(findingHighlight)
			const d2Texts = toChapterD2Texts({ graph, chapterKind, highlight })

			// the chapter's stored visual. only a finding chapter moves
			const motion = chapterKind === "finding" ? findingHighlight.motion : "none"
			const { filePath = null, codeLines = null, fixSketch = null } = findingStill ?? {}
			return {
				chapterKind,
				title,
				inspectionFindingId: inspectionFindingId ?? null,
				d2Texts,
				highlight,
				motion,
				filePath,
				codeLines,
				fixSketch,
			}
		}),
	}
}

// a highlight without its motion
function toChapterHighlight({ nodeNames, edges }: InspectionFindingHighlight): InspectionChapterHighlight {
	return { nodeNames, edges }
}

// a chapter's D2 texts. the architecture chapter shows one more group in each, and a finding chapter has its
// highlighted slice and then the plain map
function toChapterD2Texts({
	graph,
	chapterKind,
	highlight,
}: {
	graph: InspectionGraph
	chapterKind: InspectionChapterKind
	highlight: InspectionChapterHighlight
}): string[] {
	// the whole map shows every group, or the nodes alone in a graph with no group
	const wholeGroupCount = Math.max(graph.groups.length, 1)
	if (chapterKind === "architecture") {
		const shownGroupCounts = Array.from({ length: wholeGroupCount }, (_, i) => i + 1)
		return shownGroupCounts.map((shownGroupCount) => toInspectionDiagramD2Text({ graph, shownGroupCount }))
	}

	// a finding chapter's lit slice, then its plain map
	return [
		toInspectionDiagramD2Text({ graph, shownGroupCount: wholeGroupCount, highlight }),
		toInspectionDiagramD2Text({ graph, shownGroupCount: wholeGroupCount }),
	]
}

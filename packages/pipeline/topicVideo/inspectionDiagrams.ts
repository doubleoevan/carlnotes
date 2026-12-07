// an inspection topic video's diagrams: the architecture read's graph, the D2 text that code writes from it, the svg
// that D2's WebAssembly build renders from that text, and the png still that resvg draws from the svg. every still of
// one graph shares one D2 layout, and a still differs from the others in its styles alone

import { darkRoast } from "@carlnotes/nightshift/colors"
import { Resvg, renderAsync } from "@resvg/resvg-js"
import { D2 } from "@terrastruct/d2"
import sharp from "sharp"
import { z } from "zod"
import { FONTS_URL } from "../cardElementPng"
import { ESPRESSO, VIDEO_HEIGHT, VIDEO_WIDTH } from "./videoFrames"

// a graph of over this many nodes is drawn as its groups alone
const MAX_DRAWN_NODE_COUNT = 40

// a label shows at most this many characters of its name
const MAX_LABEL_CHARS = 60

// the box a diagram fits inside on the film's frame, clear of the lower third at the bottom left
const DIAGRAM_AREA = { left: 40, top: 32, width: VIDEO_WIDTH - 80, height: 540 }

// the look of a group's container, a node's box, a lit node's box, an edge, and a lit edge on the film's espresso.
// labels are large, because a diagram shrinks to fit the frame
const GROUP_LOOK = {
	fill: darkRoast.card,
	stroke: darkRoast.border,
	fontColor: darkRoast.mutedForeground,
	fontSize: 30,
}
const NODE_LOOK = { fill: darkRoast.muted, stroke: darkRoast.input, fontColor: darkRoast.foreground, fontSize: 24 }
const HIGHLIGHTED_NODE_LOOK = {
	...NODE_LOOK,
	fill: darkRoast.primary,
	stroke: darkRoast.primary,
	fontColor: darkRoast.primaryForeground,
}
export const EDGE_LOOK = { stroke: darkRoast.mutedForeground }
export const HIGHLIGHTED_EDGE_LOOK = { stroke: darkRoast.primary }

// the width of every line a diagram draws
const STROKE_WIDTH = 3

// the mask attribute by which D2 cuts a gap in a line where another line crosses it
const CROSSING_GAP_MASK_PATTERN = / mask="url\(#d2-[\w-]+-cg\d+\)"/g

// the opacity of an element that has not appeared yet. D2 moves the layout if an edge's opacity is 0, so a hidden
// element keeps a trace too faint to change a pixel
const HIDDEN_OPACITY = 0.001

// Karla at its regular and semibold weights, the body font that the diagrams' labels show in
const KARLA_FONT_PATHS = ["Karla-Regular.ttf", "Karla-SemiBold.ttf"].map(
	(fontFileName) => new URL(fontFileName, FONTS_URL).pathname,
)
const [karlaRegularFont, karlaSemiBoldFont] = await Promise.all(
	KARLA_FONT_PATHS.map((fontPath) => Bun.file(fontPath).bytes()),
)

// D2 measures its labels in Karla, adds no padding, and draws its background in espresso
const D2_RENDER_OPTIONS = {
	fontRegular: karlaRegularFont,
	fontItalic: karlaRegularFont,
	fontBold: karlaSemiBoldFont,
	fontSemibold: karlaSemiBoldFont,
	pad: 0,
	themeOverrides: { n7: ESPRESSO },
}

// resvg draws every label in Karla. it ignores the fonts D2 embeds in the svg, and reads no font from the system.
// the fonts go by path, because resvg ignores the zoom if they go as bytes
const RESVG_FONT_OPTIONS = {
	font: { loadSystemFonts: false, fontFiles: KARLA_FONT_PATHS, defaultFontFamily: "Karla" },
}

// one edge of the graph, from one node's name to another's
const inspectionGraphEdge = z.object({ from: z.string().min(1), to: z.string().min(1) })
type InspectionGraphEdge = z.infer<typeof inspectionGraphEdge>

// the architecture read's graph: its components as nodes, the edges between them, and its groups in the order the
// architecture read lists them. a group lists its nodes by name
export const inspectionGraph = z.object({
	nodes: z.array(z.object({ name: z.string().min(1) })),
	edges: z.array(inspectionGraphEdge),
	groups: z.array(z.object({ name: z.string().min(1), nodeNames: z.array(z.string()) })),
})
export type InspectionGraph = z.infer<typeof inspectionGraph>

// the nodes and edges a still lights, by name
type InspectionDiagramHighlight = { nodeNames: string[]; edges: InspectionGraphEdge[] }

// the graph, how many of its groups show in the graph's order, and what the still lights. a node in no group shows
// with the first group, and an edge once both its ends show
type ToInspectionDiagramD2TextOptions = {
	graph: InspectionGraph
	shownGroupCount?: number
	highlight?: InspectionDiagramHighlight
}

// one box the D2 text draws: its D2 path, its quoted label, the group it shows with, and whether it is lit
type DiagramBox = { path: string; label: string; groupIndex: number; isHighlighted: boolean }

// one arrow between two boxes, and whether it is lit. an end that names no box is undefined
type DiagramArrow = { from: DiagramBox; to: DiagramBox; isHighlighted: boolean }
type DiagramArrowCandidate = { from?: DiagramBox; to?: DiagramBox; isHighlighted: boolean }

// the groups drawn as containers, the boxes drawn inside or beside them, and the arrows between the boxes
type DiagramShapes = { containers: DiagramBox[]; boxes: DiagramBox[]; arrows: DiagramArrow[] }

// one element's look in a still: its colors, its label's size, and whether it shows
type ElementStyle = { fill?: string; stroke: string; fontColor?: string; fontSize?: number; isShown: boolean }

/**
 * Returns the D2 text of a graph's diagram. Node ids are generated, every name is a quoted label cut to 60 characters,
 * and a graph of over 40 nodes is drawn as its groups alone. The text for any shown group count or highlight differs
 * in its styles alone, so every still of one graph has one layout.
 */
export function toInspectionDiagramD2Text({
	graph,
	shownGroupCount = graph.groups.length,
	highlight = { nodeNames: [], edges: [] },
}: ToInspectionDiagramD2TextOptions): string {
	// the shapes of the nodes inside their groups, or of the groups alone
	const isGroupsAlone = graph.nodes.length > MAX_DRAWN_NODE_COUNT
	const { containers, boxes, arrows } = isGroupsAlone
		? toGroupDiagramShapes(graph, highlight)
		: toNodeDiagramShapes(graph, highlight)

	// a box shows once its group does, and an arrow once both its boxes show
	const isBoxShown = (box: DiagramBox): boolean => box.groupIndex < shownGroupCount
	const containerLines = containers.map((container) =>
		toBoxLine(container, { ...GROUP_LOOK, isShown: isBoxShown(container) }),
	)
	const boxLines = boxes.map((box) =>
		toBoxLine(box, { ...(box.isHighlighted ? HIGHLIGHTED_NODE_LOOK : NODE_LOOK), isShown: isBoxShown(box) }),
	)
	const arrowLines = arrows.map((arrow) =>
		toArrowLine(arrow, {
			...(arrow.isHighlighted ? HIGHLIGHTED_EDGE_LOOK : EDGE_LOOK),
			isShown: isBoxShown(arrow.from) && isBoxShown(arrow.to),
		}),
	)
	return ["direction: right", ...containerLines, ...boxLines, ...arrowLines, ""].join("\n")
}

/**
 * Renders each D2 text to an svg with D2's WebAssembly build. The source is the one text alone, so an import has no file
 * to read, and the render loads no remote icon and makes no network request.
 */
export async function renderInspectionDiagramSvgs(d2Texts: string[]): Promise<string[]> {
	// one D2 worker renders the batch, and stops once it is done
	const d2 = new D2()
	try {
		const diagramSvgs = await Promise.all(
			d2Texts.map((d2Text) => d2.renderSVG({ fs: { index: d2Text } }, D2_RENDER_OPTIONS)),
		)

		// drop the gaps D2 cuts in a line where another line crosses it, so an edge that has not appeared yet leaves no
		// gap in one that has
		return diagramSvgs.map((diagramSvg) => diagramSvg.replace(CROSSING_GAP_MASK_PATTERN, ""))
	} finally {
		await d2.dispose()
	}
}

/**
 * Returns a diagram's svg as a png still at the film's size: the diagram as large as fits above the lower third,
 * centered on espresso.
 */
export async function toInspectionDiagramPng(diagramSvg: string): Promise<Uint8Array> {
	// draw the diagram at the zoom that fits it, then center it in its area on an espresso frame
	const { zoom, left, top } = toInspectionDiagramPlacement(diagramSvg)
	const diagramImage = await renderAsync(diagramSvg, { ...RESVG_FONT_OPTIONS, fitTo: { mode: "zoom", value: zoom } })
	return sharp({ create: { width: VIDEO_WIDTH, height: VIDEO_HEIGHT, channels: 3, background: ESPRESSO } })
		.composite([{ input: diagramImage.asPng(), left, top }])
		.png()
		.toBuffer()
}

// where a diagram sits on its still: its zoom and the frame pixel of its top left corner
type InspectionDiagramPlacement = { zoom: number; left: number; top: number }

/**
 * Returns where a diagram's svg sits on its still: the zoom that fits it inside its area, never above its own size, and
 * the corner that centers it there.
 */
export function toInspectionDiagramPlacement(diagramSvg: string): InspectionDiagramPlacement {
	// the zoom that fits the diagram inside its area, and its drawn size at that zoom
	const { width, height } = new Resvg(diagramSvg, RESVG_FONT_OPTIONS)
	const zoom = Math.min(DIAGRAM_AREA.width / width, DIAGRAM_AREA.height / height, 1)
	const left = DIAGRAM_AREA.left + Math.round((DIAGRAM_AREA.width - Math.ceil(width * zoom)) / 2)
	const top = DIAGRAM_AREA.top + Math.round((DIAGRAM_AREA.height - Math.ceil(height * zoom)) / 2)
	return { zoom, left, top }
}

// the shapes of a graph's nodes inside their groups' containers. a node in no group sits outside every container
function toNodeDiagramShapes(graph: InspectionGraph, highlight: InspectionDiagramHighlight): DiagramShapes {
	// each group as a container, in the graph's order
	const groupIndexByNodeName = toGroupIndexByNodeName(graph)
	const containers = graph.groups.map((group, groupIndex) => ({
		path: `g${groupIndex + 1}`,
		label: toD2Label(group.name),
		groupIndex,
		isHighlighted: false,
	}))

	// each node inside its group's container, or at the top level with the first group
	const boxByNodeName = new Map<string, DiagramBox>()
	graph.nodes.forEach((node, i) => {
		const groupIndex = groupIndexByNodeName.get(node.name)
		const containerPath = groupIndex === undefined ? "" : `g${groupIndex + 1}.`
		boxByNodeName.set(node.name, {
			path: `${containerPath}n${i + 1}`,
			label: toD2Label(node.name),
			groupIndex: groupIndex ?? 0,
			isHighlighted: highlight.nodeNames.includes(node.name),
		})
	})

	// each edge as an arrow between its nodes' boxes
	const arrows = toArrows(
		graph.edges.map((edge) => ({
			from: boxByNodeName.get(edge.from),
			to: boxByNodeName.get(edge.to),
			isHighlighted: isEdgeHighlighted(edge, highlight),
		})),
	)
	return { containers, boxes: [...boxByNodeName.values()], arrows }
}

// the shapes of a graph's groups alone. a group lights if it holds a lit node, and an arrow joins two groups if an edge
// joins their nodes. a node in no group counts as the first group's
function toGroupDiagramShapes(graph: InspectionGraph, highlight: InspectionDiagramHighlight): DiagramShapes {
	// the group box each known node counts toward
	const groupIndexByNodeName = toGroupIndexByNodeName(graph)
	const nodeNames = new Set(graph.nodes.map((node) => node.name))
	const toNodeGroupIndex = (nodeName: string): number => groupIndexByNodeName.get(nodeName) ?? 0

	// each group as a box, lit if it holds a lit node
	const litGroupIndexes = new Set(highlight.nodeNames.map(toNodeGroupIndex))
	const boxes = graph.groups.map((group, groupIndex) => ({
		path: `g${groupIndex + 1}`,
		label: toD2Label(group.name),
		groupIndex,
		isHighlighted: litGroupIndexes.has(groupIndex),
	}))

	// each edge between known nodes of two different groups, as an arrow between those groups' boxes
	const toNodeGroupBox = (nodeName: string): DiagramBox | undefined =>
		nodeNames.has(nodeName) ? boxes[toNodeGroupIndex(nodeName)] : undefined
	const arrowCandidates = graph.edges.map((edge) => ({
		from: toNodeGroupBox(edge.from),
		to: toNodeGroupBox(edge.to),
		isHighlighted: isEdgeHighlighted(edge, highlight),
	}))
	const arrows = toArrows(arrowCandidates.filter((arrowCandidate) => arrowCandidate.from !== arrowCandidate.to))
	return { containers: [], boxes, arrows }
}

// the index of the first group that lists each node
function toGroupIndexByNodeName(graph: InspectionGraph): Map<string, number> {
	// a node listed by two groups keeps the first
	const groupIndexByNodeName = new Map<string, number>()
	graph.groups.forEach((group, groupIndex) => {
		for (const nodeName of group.nodeNames) {
			if (!groupIndexByNodeName.has(nodeName)) {
				groupIndexByNodeName.set(nodeName, groupIndex)
			}
		}
	})

	return groupIndexByNodeName
}

// the arrows whose ends both name a box, with a repeated arrow drawn once and lit if any copy is
function toArrows(arrowCandidates: DiagramArrowCandidate[]): DiagramArrow[] {
	const arrowByPaths = new Map<string, DiagramArrow>()
	for (const { from, to, isHighlighted } of arrowCandidates) {
		// an end that names no box draws nothing
		if (!from || !to) {
			continue
		}

		// keep the first copy of a repeated arrow
		const arrowPaths = `${from.path} -> ${to.path}`
		const isAnyCopyHighlighted = isHighlighted || Boolean(arrowByPaths.get(arrowPaths)?.isHighlighted)
		arrowByPaths.set(arrowPaths, { from, to, isHighlighted: isAnyCopyHighlighted })
	}
	return [...arrowByPaths.values()]
}

// whether a highlight names an edge
function isEdgeHighlighted(edge: InspectionGraphEdge, highlight: InspectionDiagramHighlight): boolean {
	return highlight.edges.some((highlightEdge) => highlightEdge.from === edge.from && highlightEdge.to === edge.to)
}

// a name as a quoted D2 label: cut to 60 characters, with its backslashes, quotes, dollar signs, and newlines escaped,
// so a name is never read as D2 markup
function toD2Label(name: string): string {
	// cut by characters, so a cut never splits an emoji, then escape what D2 reads inside a quoted string
	const cutName = Array.from(name).slice(0, MAX_LABEL_CHARS).join("")
	const escapedName = cutName
		.replaceAll("\\", "\\\\")
		.replaceAll('"', '\\"')
		.replaceAll("$", "\\$")
		.replace(/\r\n|\r|\n/g, "\\n")
	return `"${escapedName}"`
}

// a box's D2 line: its path, its label, and its style
function toBoxLine(box: DiagramBox, elementStyle: ElementStyle): string {
	return `${box.path}: ${box.label} {style: ${toD2Style(elementStyle)}}`
}

// an arrow's D2 line: its two paths and its style
function toArrowLine(arrow: DiagramArrow, elementStyle: ElementStyle): string {
	return `${arrow.from.path} -> ${arrow.to.path}: {style: ${toD2Style(elementStyle)}}`
}

// an element's D2 style map. every still writes the same keys, so stills differ in their values alone
function toD2Style({ fill, stroke, fontColor, fontSize, isShown }: ElementStyle): string {
	const styleEntries = [
		fill && `fill: "${fill}"`,
		`stroke: "${stroke}"`,
		`stroke-width: ${STROKE_WIDTH}`,
		fontColor && `font-color: "${fontColor}"`,
		fontSize && `font-size: ${fontSize}`,
		`opacity: ${isShown ? 1 : HIDDEN_OPACITY}`,
	]
	return `{${styleEntries.filter(Boolean).join("; ")}}`
}

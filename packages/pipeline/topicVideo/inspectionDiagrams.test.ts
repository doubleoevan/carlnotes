// the inspection diagrams' tests: the D2 text that code writes, a name drawn as its label alone, a large graph drawn as
// its groups, and a render that makes no network request.
// set INSPECTION_STILLS_OUTPUT to a folder, such as ui-tests/output/inspectionStills, to write each png there for a look
import { expect, spyOn, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { darkRoast, toColorChannels } from "@carlnotes/nightshift/colors"
import sharp from "sharp"
import {
	type InspectionGraph,
	inspectionGraph,
	renderInspectionDiagramSvgs,
	toInspectionDiagramD2Text,
	toInspectionDiagramPng,
} from "./inspectionDiagrams"

// the folder to write the stills to for a look, if one is set
const INSPECTION_STILLS_OUTPUT = Bun.env.INSPECTION_STILLS_OUTPUT

// a repository's architecture of 12 components in four groups, read through the graph's shape
const TWELVE_NODE_GRAPH = inspectionGraph.parse({
	nodes: [
		"Pages",
		"Components",
		"Stores",
		"Routes",
		"Authorization",
		"Billing",
		"MCP server",
		"Temporal workflows",
		"Scan pipeline",
		"Film render",
		"Postgres",
		"Redis",
	].map((name) => ({ name })),
	edges: [
		{ from: "Pages", to: "Components" },
		{ from: "Components", to: "Stores" },
		{ from: "Stores", to: "Routes" },
		{ from: "Routes", to: "Authorization" },
		{ from: "Routes", to: "Billing" },
		{ from: "Routes", to: "MCP server" },
		{ from: "Routes", to: "Temporal workflows" },
		{ from: "Temporal workflows", to: "Scan pipeline" },
		{ from: "Temporal workflows", to: "Film render" },
		{ from: "Scan pipeline", to: "Postgres" },
		{ from: "Billing", to: "Postgres" },
		{ from: "Authorization", to: "Redis" },
		{ from: "Film render", to: "Postgres" },
	],
	groups: [
		{ name: "Web app", nodeNames: ["Pages", "Components", "Stores"] },
		{ name: "API", nodeNames: ["Routes", "Authorization", "Billing", "MCP server"] },
		{ name: "Worker", nodeNames: ["Temporal workflows", "Scan pipeline", "Film render"] },
		{ name: "Data", nodeNames: ["Postgres", "Redis"] },
	],
})

// write a still for a look if a folder is set
async function writeStillForCheck(fileName: string, stillPng: Uint8Array): Promise<void> {
	if (!INSPECTION_STILLS_OUTPUT) {
		return
	}
	await mkdir(INSPECTION_STILLS_OUTPUT, { recursive: true })
	await Bun.write(join(INSPECTION_STILLS_OUTPUT, fileName), stillPng)
}

// a graph of a number of nodes, each in one of a number of groups in turn
function toGraphOfSize(nodeCount: number, groupCount: number): InspectionGraph {
	const nodeNames = Array.from({ length: nodeCount }, (_, i) => `Component ${i + 1}`)
	return {
		nodes: nodeNames.map((name) => ({ name })),
		edges: nodeNames.slice(1).map((name, i) => ({ from: nodeNames[i] ?? "", to: name })),
		groups: Array.from({ length: groupCount }, (_, groupIndex) => ({
			name: `Group ${groupIndex + 1}`,
			nodeNames: nodeNames.filter((_, i) => i % groupCount === groupIndex),
		})),
	}
}

// the D2 text holds generated ids, quoted labels, and one style map on each line
test("the D2 text of a graph with a highlight and one group shown", () => {
	// two groups, a node in no group, three edges, and a lit node and edge with the first group shown
	const graph: InspectionGraph = {
		nodes: [{ name: "API" }, { name: "Worker" }, { name: "Postgres" }, { name: "Billing" }],
		edges: [
			{ from: "API", to: "Worker" },
			{ from: "Worker", to: "Postgres" },
			{ from: "API", to: "Billing" },
		],
		groups: [
			{ name: "Services", nodeNames: ["API", "Worker"] },
			{ name: "Data", nodeNames: ["Postgres"] },
		],
	}
	const highlight = { nodeNames: ["Worker"], edges: [{ from: "Worker", to: "Postgres" }] }
	const d2Text = toInspectionDiagramD2Text({ graph, shownGroupCount: 1, highlight })
	expect(d2Text.split("\n")).toMatchInlineSnapshot(`
	  [
	    "direction: right",
	    "g1: "Services" {style: {fill: "#0f0c09"; stroke: "#b3a48c"; stroke-width: 4; font-color: "#cfe29a"; font-size: 36; bold: true; opacity: 1}}",
	    "g2: "Data" {style: {fill: "#0f0c09"; stroke: "#b3a48c"; stroke-width: 4; font-color: "#cfe29a"; font-size: 36; bold: true; opacity: 0.001}}",
	    "g1.n1: "API" {style: {fill: "#302417"; stroke: "#a3dcef"; stroke-width: 4; font-color: "#f4ebdc"; font-size: 32; bold: true; opacity: 1}}",
	    "g1.n2: "Worker" {style: {fill: "#f09050"; stroke: "#f09050"; stroke-width: 4; font-color: "#1a1511"; font-size: 32; bold: true; opacity: 1}}",
	    "g2.n3: "Postgres" {style: {fill: "#302417"; stroke: "#a3dcef"; stroke-width: 4; font-color: "#f4ebdc"; font-size: 32; bold: true; opacity: 0.001}}",
	    "n4: "Billing" {style: {fill: "#302417"; stroke: "#a3dcef"; stroke-width: 4; font-color: "#f4ebdc"; font-size: 32; bold: true; opacity: 1}}",
	    "g1.n1 -> g1.n2: {style: {stroke: "#f4ebdc"; stroke-width: 4; opacity: 1}}",
	    "g1.n2 -> g2.n3: {style: {stroke: "#f09050"; stroke-width: 4; opacity: 0.001}}",
	    "g1.n1 -> n4: {style: {stroke: "#f4ebdc"; stroke-width: 4; opacity: 1}}",
	    "",
	  ]
	`)
})

// a name that holds D2 syntax reaches the diagram as its label alone, and a long name is cut to 60 characters
test("a node name with D2 syntax in it is escaped and drawn as its label", async () => {
	// a name that would add an edge, an icon, a variable, and a second line if it were read as markup. \u0024 is the
	// dollar sign of a D2 variable
	const markupName = 'api -> db: { icon: https://example.com/x.png } "q" \\ \u0024{s}\nx'
	const longName = "a".repeat(90)
	const graph: InspectionGraph = {
		nodes: [{ name: markupName }, { name: longName }],
		edges: [],
		groups: [{ name: "Group", nodeNames: [markupName, longName] }],
	}
	const d2Text = toInspectionDiagramD2Text({ graph })

	// the name is one quoted label with its quotes, backslashes, dollar sign, and newline escaped
	expect(d2Text).toContain(
		'g1.n1: "api -> db: { icon: https://example.com/x.png } \\"q\\" \\\\ \\\u0024{s}\\nx" {style:',
	)
	expect(d2Text).toContain(`g1.n2: "${"a".repeat(60)}" {style:`)

	// the svg draws two nodes in one group, no edge, and no image, with the whole name as text
	const [diagramSvg = ""] = await renderInspectionDiagramSvgs([d2Text])
	expect(diagramSvg.match(/<g class="shape"/g)).toHaveLength(3)
	expect(diagramSvg).not.toContain('class="connection')
	expect(diagramSvg).not.toContain("<image")
	expect(diagramSvg).toContain("api -&gt; db: { icon: https://example.com/x.png }")
	expect(diagramSvg).not.toContain("a".repeat(61))
})

// a graph of over 40 nodes shows its groups and no node, and a graph of 40 shows its nodes inside their groups
test("a graph of 41 nodes shows its groups and no node", async () => {
	// the D2 text of 41 nodes names the five groups alone, and of 40 names every node
	const groupsAloneD2Text = toInspectionDiagramD2Text({ graph: toGraphOfSize(41, 5) })
	const nodesD2Text = toInspectionDiagramD2Text({ graph: toGraphOfSize(40, 5) })
	expect(groupsAloneD2Text).not.toContain("Component ")
	expect(groupsAloneD2Text.match(/^g\d+: "Group \d"/gm)).toHaveLength(5)
	expect(nodesD2Text.match(/^g\d+\.n\d+: "Component \d+"/gm)).toHaveLength(40)

	// the svg of 41 nodes draws five shapes and the arrows between the groups
	const [groupsAloneSvg = ""] = await renderInspectionDiagramSvgs([groupsAloneD2Text])
	expect(groupsAloneSvg.match(/<g class="shape"/g)).toHaveLength(5)
	expect(groupsAloneSvg).not.toContain("Component ")
	await writeStillForCheck("diagram-41-nodes.png", await toInspectionDiagramPng(groupsAloneSvg))
})

// the render reads only the text it is given: no fetch, and no request to the urls a name holds
test("the renderer makes no network request", async () => {
	// a local server that counts each request, and a fetch that counts each call
	let requestCount = 0
	const server = Bun.serve({
		port: 0,
		fetch: () => {
			requestCount += 1
			return new Response("")
		},
	})
	const fetchSpy = spyOn(globalThis, "fetch")

	// names that point an icon and an import at the server
	const serverUrl = `http://127.0.0.1:${server.port}`
	const graph: InspectionGraph = {
		nodes: [{ name: `icon: ${serverUrl}/icon.png` }, { name: `...@${serverUrl}/import` }],
		edges: [{ from: `icon: ${serverUrl}/icon.png`, to: `...@${serverUrl}/import` }],
		groups: [{ name: `{ icon: ${serverUrl}/group.png }`, nodeNames: [`icon: ${serverUrl}/icon.png`] }],
	}

	// render both svgs and their stills, then stop the server and the spy
	let fetchCallCount = 0
	try {
		const diagramSvgs = await renderInspectionDiagramSvgs([
			toInspectionDiagramD2Text({ graph }),
			toInspectionDiagramD2Text({ graph, highlight: { nodeNames: [`icon: ${serverUrl}/icon.png`], edges: [] } }),
		])
		await Promise.all(diagramSvgs.map(toInspectionDiagramPng))
		expect(diagramSvgs.join("")).not.toContain("<image")
	} finally {
		fetchCallCount = fetchSpy.mock.calls.length
		fetchSpy.mockRestore()
		await server.stop(true)
	}

	// neither the server nor fetch saw a request
	expect(requestCount).toBe(0)
	expect(fetchCallCount).toBe(0)
})

// every still of a graph has one layout: each group as it appears, and a highlight, at the film's size
test("the stills of each group as it appears and of a highlight share one layout at the film's size", async () => {
	// one D2 text for each group as it appears, and one with a node and an edge lit
	const groupD2Texts = TWELVE_NODE_GRAPH.groups.map((_, groupIndex) =>
		toInspectionDiagramD2Text({ graph: TWELVE_NODE_GRAPH, shownGroupCount: groupIndex + 1 }),
	)
	const highlightD2Text = toInspectionDiagramD2Text({
		graph: TWELVE_NODE_GRAPH,
		highlight: { nodeNames: ["Temporal workflows"], edges: [{ from: "Temporal workflows", to: "Scan pipeline" }] },
	})
	const diagramSvgs = await renderInspectionDiagramSvgs([...groupD2Texts, highlightD2Text])

	// each svg draws the 16 shapes at the same places, so the layout never moves between stills
	const shapePlaces = diagramSvgs.map((diagramSvg) => diagramSvg.match(/<rect x="[\d.-]+" y="[\d.-]+"/g)?.join())
	expect(new Set(shapePlaces).size).toBe(1)
	for (const diagramSvg of diagramSvgs) {
		expect(diagramSvg.match(/<g class="shape"/g)).toHaveLength(16)
	}

	// each still has the dark theme’s hero background out to the edge of the film frame
	const diagramPngs = await Promise.all(diagramSvgs.map(toInspectionDiagramPng))
	for (const [i, diagramPng] of diagramPngs.entries()) {
		const { data, info } = await sharp(diagramPng).removeAlpha().raw().toBuffer({ resolveWithObject: true })
		expect(info).toMatchObject({ width: 1280, height: 720 })
		expect([...data.subarray(0, 3)]).toEqual(toColorChannels(darkRoast.hero).channels)
		await writeStillForCheck(`diagram-still-${i + 1}.png`, diagramPng)
	}
})

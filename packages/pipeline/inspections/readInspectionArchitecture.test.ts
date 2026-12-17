// the architecture read over a stubbed model: a Security read stores its texts with the secret values of the READMEs it
// read redacted, and another kind's read stores them as returned
import { afterEach, expect, mock, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { readInspectionArchitecture } from "./readInspectionArchitecture"

// a token the README's quick start holds, joined at run time so no token-shaped literal is in the source
const README_TOKEN = ["ghp", "Zt8mQ2vL9xR4cW7kP3nB6yHf"].join("_")

// put every spy back
afterEach(() => {
	mock.restore()
})

// the read of a repository whose README holds the token, over a model that echoes it in each text it returns
async function readArchitectureEchoingToken(
	inspectionKind: InspectionKind,
): ReturnType<typeof readInspectionArchitecture> {
	// the model's map, with the token in a role, an edge label and a risk place
	const echoedArchitecture = {
		components: [
			{ name: "Api", role: `Serves orders with ${README_TOKEN}`, filePaths: ["src/api.ts"] },
			{ name: "Store", role: "Saves orders", filePaths: ["src/store.ts"] },
		],
		edges: [{ from: "Api", to: "Store", label: `writes with ${README_TOKEN}` }],
		groups: [{ name: "Server", componentNames: ["Api", "Store"] }],
		riskPlaces: [{ path: "src/api.ts", description: `reads ${README_TOKEN} at start` }],
	}
	stubInspectModel(async (request) => {
		if (inspectionKind === "security" || inspectionKind === "performance") {
			expect(JSON.stringify(request)).not.toContain(README_TOKEN)
		}
		return toStubTextTurn(JSON.stringify(echoedArchitecture))
	})

	// the snapshot and its tree
	const snapshotFiles = new Map([
		["README.md", `Run with GITHUB_TOKEN=${README_TOKEN}`],
		["src/api.ts", "export const api = 1"],
		["src/store.ts", "export const store = 1"],
	])
	const treeEntries = [...snapshotFiles.entries()].map(([filePath, fileText]) => ({
		path: filePath,
		size: fileText.length,
	}))
	return readInspectionArchitecture({
		inspectionKind,
		treeEntries,
		snapshotFiles,
		findings: [],
		riskPlaces: [],
		limitCents: 500,
	})
}

test.each(["security", "performance"] as const)(
	"%s redacts repeated values in the architecture",
	async (inspectionKind) => {
		const { architecture } = await readArchitectureEchoingToken(inspectionKind)
		expect(JSON.stringify(architecture)).not.toContain(README_TOKEN)
		expect(architecture.components[0]?.role).toBe(`Serves orders with ••••${README_TOKEN.slice(-4)}`)
		expect(architecture.edges[0]?.label).toBe(`writes with ••••${README_TOKEN.slice(-4)}`)
		expect(architecture.riskPlaces[0]?.description).toBe(`reads ••••${README_TOKEN.slice(-4)} at start`)
	},
)

test("another kind's read stores its texts as returned", async () => {
	const { architecture } = await readArchitectureEchoingToken("quality")
	expect(architecture.components[0]?.role).toBe(`Serves orders with ${README_TOKEN}`)
})

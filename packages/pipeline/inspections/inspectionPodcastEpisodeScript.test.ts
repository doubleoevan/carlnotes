// the inspection podcast episode's script calls: each is priced at the alias that served it, the fallback's prices if
// the fallback served it, and sends a strict schema whose null keys parse as absent
import { expect, test } from "bun:test"
import {
	generateInspectionChapterDraft,
	generateInspectionPodcastEpisodeOutline,
} from "./inspectionPodcastEpisodeScript"
import {
	OUTLINE,
	SCRIPT_INPUT,
	sendStubbedScriptCall,
	sentChatRequestBodies,
} from "./inspectionPodcastEpisodeScriptTestFixtures"

// an outline call priced at the alias the proxy says served it
async function toOutlineCostDollars(servedAlias: string): Promise<number> {
	const outlineResult = await sendStubbedScriptCall(servedAlias, OUTLINE, () =>
		generateInspectionPodcastEpisodeOutline(SCRIPT_INPUT),
	)
	return outlineResult.costDollars
}

// the paths of every object in a JSON Schema that leaves one of its properties out of required
function findOptionalKeyPaths(jsonSchema: unknown, path = "$"): string[] {
	// a value that is not an object holds no schema
	if (typeof jsonSchema !== "object" || jsonSchema === null) {
		return []
	}

	// this object's optional keys, then each nested schema's
	const schemaObject = jsonSchema as { properties?: Record<string, unknown>; required?: string[] }
	const optionalKeyPaths = Object.keys(schemaObject.properties ?? {})
		.filter((key) => !schemaObject.required?.includes(key))
		.map((key) => `${path}.${key}`)
	return [
		...optionalKeyPaths,
		...Object.entries(schemaObject).flatMap(([key, value]) => findOptionalKeyPaths(value, `${path}.${key}`)),
	]
}

test("an outline call is priced at the script alias, or at the fallback's prices if the fallback served it", async () => {
	// 1,000 input and 1,000 output tokens: $0.048 on Claude Fable 5.2, and $0.024 on Claude Opus 5.5
	expect(await toOutlineCostDollars("code-inspection-model")).toBeCloseTo(0.048, 6)
	expect(await toOutlineCostDollars("code-inspection-model-fallback")).toBeCloseTo(0.024, 6)
})

test("a chapter call sends a strict schema with every key required, and a null key parses as absent", async () => {
	// a chapter draft with no cold open, highlight, sign-off, goodbye, or style
	sentChatRequestBodies.length = 0
	const turn = { speaker: "host" as const, text: "The order list reads each customer on its own.", componentNames: [] }
	const chapterDraftResult = await sendStubbedScriptCall(
		"code-inspection-model",
		{ coldOpen: null, parts: [{ turns: [{ ...turn, style: null }] }], highlight: null, signOff: null, goodbye: null },
		() => generateInspectionChapterDraft({ ...SCRIPT_INPUT, outline: OUTLINE, chapterIndex: 0 }),
	)

	// the schema is strict with no optional key, and the draft has no null key
	const responseFormat = sentChatRequestBodies[0]?.response_format as {
		json_schema: { strict: boolean; schema: unknown }
	}
	expect(responseFormat.json_schema.strict).toBe(true)
	expect(findOptionalKeyPaths(responseFormat.json_schema.schema)).toEqual([])
	expect(chapterDraftResult.scriptDraft).toStrictEqual({
		coldOpen: undefined,
		parts: [{ turns: [{ ...turn, style: undefined }] }],
		highlight: undefined,
		signOff: undefined,
		goodbye: undefined,
	})
})

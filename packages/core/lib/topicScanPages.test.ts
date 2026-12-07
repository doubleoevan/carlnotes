import { expect, test } from "bun:test"
import { toDeleteTopicLine } from "./topicScanPages"

// a Topic that runs Scans with 2 findings and 4 scans in its history
const SCAN_TOPIC = {
	name: "Espresso",
	findings: [{}, {}],
	scans: [],
	scansPage: { totalCount: 4 },
	inspectionKind: null,
} as unknown as Parameters<typeof toDeleteTopicLine>[0]

test("the delete line counts a Topic's findings and scans", () => {
	expect(toDeleteTopicLine(SCAN_TOPIC)).toBe("'Espresso' and its 2 findings and 4 scans go with it.")
})

test("the delete line counts an inspection Topic's Inspection Findings and Inspections", () => {
	const inspectionTopic = {
		...SCAN_TOPIC,
		inspectionKind: "performance" as const,
		inspectionCounts: { inspectionFindingCount: 7, inspectionCount: 3 },
	}
	expect(toDeleteTopicLine(inspectionTopic)).toBe("'Espresso' and its 7 findings and 3 inspections go with it.")
})

test("the delete line names one finding and one scan in the singular", () => {
	const oneScanTopic = { ...SCAN_TOPIC, findings: [{}], scansPage: { totalCount: 1 } } as typeof SCAN_TOPIC
	expect(toDeleteTopicLine(oneScanTopic)).toBe("'Espresso' and its 1 finding and 1 scan go with it.")
})

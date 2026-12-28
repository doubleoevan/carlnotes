import { expect, test } from "bun:test"
import { buildContextPrompt } from "@carlnotes/pipeline/attach"
import { toExtractedAttachment } from "@carlnotes/pipeline/attachExtraction"
import { ATTACHMENT_SUMMARIES_CASES, shortDocuments } from "./attachmentSummariesCases"
import { toImagePng } from "./attachmentSummariesProviders"

test("short inputs stay verbatim, long inputs cover all chunks and the clipped tail", () => {
	for (const doc of shortDocuments) {
		expect(toExtractedAttachment(doc).verbatimContext).toBe(doc)
	}
	for (const entry of ATTACHMENT_SUMMARIES_CASES) {
		if (entry.attachmentKind !== "document") {
			continue
		}
		// verify both the first page and last available evidence
		const { chunks } = toExtractedAttachment(entry.documentText)
		expect(chunks.length).toBeGreaterThan(2)
		const visible = chunks.join("")
		// distinguish truncation from balanced final chunks
		if (entry.description.includes("cut")) {
			expect(visible).toContain("Replaced the pump")
			expect(visible).not.toContain("the boiler stopped")
			expect(visible).not.toContain("$4,200")
		} else {
			// preserve the final record of every uncut attachment
			expect(visible).toBe(entry.documentText)
		}
	}
})

test("render the supplied labels without relying on installed system fonts", async () => {
	for (const example of ATTACHMENT_SUMMARIES_CASES) {
		if (example.attachmentKind === "image") {
			// check the real PNG dimensions against each drawing
			const bytes = Buffer.from(await toImagePng(example.imageSvg))
			expect(bytes.toString("ascii", 1, 4)).toBe("PNG")
			expect(example.imageSvg).toContain(`width="${bytes.readUInt32BE(16)}"`)
			expect(example.imageSvg).toContain(`height="${bytes.readUInt32BE(20)}"`)
		}
	}
})

test("send complete register rows to the writer at chunk boundaries and the final extract limit", async () => {
	// use a different record size from the evaluation cases
	const record = "Inspection forms returned by the library team."
	const document = Array.from({ length: 1800 }, (_, i) => `Entry ${i} ${record}`).join("\n")
	const { chunks, charCount } = toExtractedAttachment(document)
	expect(charCount).toBe(document.length)
	expect(chunks.join("")).toContain("The document is cut here.")
	for (const part of chunks) {
		// verify exactly what reaches Carl, including the final clipped part
		const { prompt } = await buildContextPrompt(part)
		expect(part.startsWith("Entry ")).toBe(true)
		const rows = prompt.split("\n").filter((line) => line.startsWith("Entry "))
		expect(rows.length).toBeGreaterThan(0)
		expect(rows.every((line) => line.trimEnd().endsWith(record))).toBe(true)
	}
})

test("early line breaks cannot push complete records beyond the writer's limit", async () => {
	// force nine long lines and an extraction notice into the eight calls
	const body = `${"œ".repeat(6999)}\n`
	const { chunks } = toExtractedAttachment(body.repeat(9) + "y".repeat(3000))
	const prompts = await Promise.all(chunks.map(async (part) => (await buildContextPrompt(part)).prompt))
	expect(prompts).toHaveLength(8)
	expect(prompts.join("").match(/œ/g)?.length).toBe(6999 * 9)
	expect(prompts.at(-1)).toContain("The document is cut here.")
	// retain a long paragraph when the previous line break is too far away
	const { prompt } = await buildContextPrompt(`${"a".repeat(4000)}\n${"z".repeat(5000)}`)
	expect(prompt).toContain("z".repeat(3999))
	expect(prompt).toContain("only the first 8,000 are included.")
})

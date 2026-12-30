import { expect, test } from "bun:test"
import { separateRepeatedRecords, toGroundedDocumentNotes } from "./attachRecords"

test("retain stated record ranges and identifiers but do not make a range from separate rows", () => {
	const document = "Record 8 signed. Record 9 signed. Pages 3–6 are missing. Loan R-030."
	const notes = "Records 8 through Record 9 signed. Pages 3–6 are missing. Loan R-030."
	expect(toGroundedDocumentNotes(notes, document)).toBe("Records signed. Pages 3–6 are missing. Loan R-030.")
	expect(toGroundedDocumentNotes("Rows 8–9: signed.", document)).toBe("Rows: signed.")
})

test("group only identical complete rows while copying each identifier and preserving exceptions", () => {
	const repeated = "The desk was checked by the evening shift."
	const entry = (id: string) => `Desk-${id} — ${repeated}`
	const note = "Desk-016 — Closed for repairs."
	const document = ["West wing", entry("010"), entry("012"), entry("014"), note, "Desk-017 — Closed for"].join("\n")
	const result = separateRepeatedRecords(document)
	// Retain the literal IDs and never infer a gap, total, or range.
	expect(result.records).toBe(`West wing\nDesk-010, Desk-012, Desk-014 — ${repeated}\n${note}`)
	expect(result.text).toBe("Desk-017 — Closed for")
})

test("keep dates, including the one exceptional day, without inventing a span", () => {
	// Use separated dates that do not prove a missing record.
	const routineEntry = "Pressure held steady all day."
	const lines = ["01", "05", "09"].map((day) => `2025-10-${day}  ${routineEntry}`)
	lines.splice(1, 0, "2025-10-03  Closed for scheduled repairs.")
	const result = separateRepeatedRecords(["October checks", ...lines].join("\n"))
	expect(result.text).toBe("")
	expect(result.records).toBe(
		`October checks\n2025-10-01, 2025-10-05, 2025-10-09 — ${routineEntry}\n2025-10-03 — Closed for scheduled repairs.`,
	)
})

test("keep the original passage when notes introduce a new document identifier", () => {
	const passage = "P-34 replaces P-30. Retire the previous version by March."
	expect(toGroundedDocumentNotes("P-34 replaces B-30.", passage)).toBe(passage)
	expect(toGroundedDocumentNotes("P-34 replaces P-30.", passage)).toBe("P-34 replaces P-30.")
})

test("lead a long list of dates with its shared fact while preserving every date", () => {
	const commonCheck = "The main doors were tested."
	const days = Array.from({ length: 20 }, (_, day) => `2025-11-${String(day + 1).padStart(2, "0")}`)
	const report = days.map((day) => `${day}  ${commonCheck}`).join("\n")
	expect(separateRepeatedRecords(report).records).toBe(`${commonCheck}\n${days.join(", ")}`)
})

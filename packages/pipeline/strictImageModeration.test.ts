// the strict image check: a violation in any frame rejects the image, and a frame without a verdict never passes
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as moderation from "@carlnotes/models/moderation"
import * as monitoring from "@carlnotes/server/monitoring"
import { toStrictImageModeration } from "./strictImageModeration"

afterEach(() => mock.restore())

test("a strict image check rejects a violating frame and never passes an unchecked one", async () => {
	const classifyImageSpy = spyOn(moderation, "classifyImage")
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const frameOptions = { frameJpegs: [new Uint8Array([1]), new Uint8Array([2])], subjectKind: "body", subjectId: "p1" }
	const cleanClassification = { outcome: "classified", verdict: { isViolation: false, category: null } } as const

	// a clean frame beside a violating one
	classifyImageSpy
		.mockResolvedValueOnce(cleanClassification)
		.mockResolvedValueOnce({ outcome: "classified", verdict: { isViolation: true, category: "violence" } })
	expect(await toStrictImageModeration(frameOptions)).toEqual({ outcome: "objectionable", category: "violence" })

	// a failed frame is unavailable and reported, and a skipped one is unavailable too
	classifyImageSpy
		.mockResolvedValueOnce(cleanClassification)
		.mockResolvedValueOnce({ outcome: "failed", error: new Error("down") })
	expect(await toStrictImageModeration(frameOptions)).toEqual({ outcome: "unavailable" })
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ moderationSubjectKind: "body", moderationSubjectId: "p1" })
	classifyImageSpy.mockResolvedValueOnce({ outcome: "skipped" }).mockResolvedValueOnce(cleanClassification)
	expect(await toStrictImageModeration(frameOptions)).toEqual({ outcome: "unavailable" })

	// an unreadable frame, then two clean ones
	classifyImageSpy.mockResolvedValueOnce({ outcome: "unreadable" }).mockResolvedValueOnce(cleanClassification)
	expect(await toStrictImageModeration(frameOptions)).toEqual({ outcome: "unreadable" })
	classifyImageSpy.mockResolvedValueOnce(cleanClassification).mockResolvedValueOnce(cleanClassification)
	expect(await toStrictImageModeration(frameOptions)).toEqual({ outcome: "clean" })

	// an image without a frame was never checked
	expect(await toStrictImageModeration({ ...frameOptions, frameJpegs: [] })).toEqual({ outcome: "unavailable" })
})

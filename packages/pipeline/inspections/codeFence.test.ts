import { expect, test } from "bun:test"
import { withoutCodeFence } from "./codeFence"

test("remove a code fence only if it opens and closes the whole answer", () => {
	const answer = '[{"id":0,"reason":"Uses ``` in a string"}]'
	const fencedAnswer = `\`\`\`json\n${answer}\n\`\`\``
	for (const acceptedAnswer of [answer, fencedAnswer, `\n\`\`\`\n${answer}\`\`\`\n`, `\`${fencedAnswer}\``]) {
		expect(JSON.parse(withoutCodeFence(acceptedAnswer))).toEqual(JSON.parse(answer))
	}
	// Refuse text before, after or between fences, because it can take the answer back.
	for (const refusedAnswer of [
		`${fencedAnswer}\nThis is wrong.`,
		`Draft:\n${fencedAnswer}`,
		`${fencedAnswer}\nBetter:\n${fencedAnswer}`,
		"```",
	]) {
		expect(() => JSON.parse(withoutCodeFence(refusedAnswer))).toThrow()
	}
})

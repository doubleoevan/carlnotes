import { expect, test } from "bun:test"
import { CODE_BLOCK_LANGUAGES } from "@carlnotes/contracts/codeBlockLanguages"
import { toCodeBlockColorLanguage, toCodeBlockSyntaxColor, toCodeBlockTokens } from "./codeBlockColors"
import { toNativeTopicPostBody } from "./nativeTopicPostBody"
import { TOPIC_POST_CODE_STORY } from "./topicPostStories"

test("the mobile reader preserves the article around untagged examples", () => {
	// keep formatting and image dimensions available to the rich text reader
	const htmlBeforeCode = '<h3>Example</h3><p><a href="https://carlnotes.com">Read</a></p>'
	const htmlAfterCode = '<br/><p><img src="/mug" width="60" height="30" /></p>'
	const codeExample =
		"<codeblock><p>// roast</p><p>const grams = 18</p><p>&nbsp;</p><p>&nbsp;&nbsp;pour(grams)</p></codeblock>"
	const bodySections = toNativeTopicPostBody(
		`<html><body>${htmlBeforeCode}${codeExample}${htmlAfterCode}</body></html>`,
	)

	// preserve nonbreaking spaces from the editor and identify Auto by its absent language
	expect(bodySections).toEqual([
		{ kind: "html", start: 0, html: htmlBeforeCode },
		{
			kind: "code",
			start: htmlBeforeCode.length,
			language: null,
			code: "// roast\nconst grams = 18\n\u00a0\n\u00a0\u00a0pour(grams)",
		},
		{ kind: "html", start: htmlBeforeCode.length + codeExample.length, html: htmlAfterCode },
	])
})

test("a named block preserves entities, multiline comments, indentation and blank lines", () => {
	// decode text once, without interpreting escaped markup
	const html =
		'<codeblock data-language="typescript"><p>/* one</p><p>two */</p><p><br /></p><p>  const cup = &quot;&lt;b&gt;&amp;amp;☕&quot;</p><p></p></codeblock>'
	const [codeBlock] = toNativeTopicPostBody(html)
	if (codeBlock?.kind !== "code") {
		throw new Error("Missing code block")
	}

	// color the whole block and keep the exact text available for selection
	const codeTokens = toCodeBlockTokens(codeBlock.code, codeBlock.language)
	expect(codeBlock.language).toBe("typescript")
	expect(codeBlock.code).toBe('/* one\ntwo */\n\n  const cup = "<b>&amp;☕"\n')
	expect(codeTokens.map((codeToken) => codeToken.content).join("")).toBe(codeBlock.code)
	expect(codeTokens[0]).toEqual({ content: "/* one\ntwo */", className: "hljs-comment" })
})

test("the reader story colors Auto and TypeScript but leaves Plain text alone", () => {
	// read the same body on both phones
	const bodySections = toNativeTopicPostBody(TOPIC_POST_CODE_STORY.html)
	const codeBlocks = bodySections.filter((bodySection) => bodySection.kind === "code")
	expect(codeBlocks.map(({ code, language }) => toCodeBlockColorLanguage(code, language))).toEqual([
		"javascript",
		"typescript",
		null,
	])
})

test("unsupported names and weak guesses keep the source text", () => {
	// handle adjacent examples from older editors
	const codeBlocks = toNativeTopicPostBody(
		'<codeblock>Pour slowly.</codeblock><codeblock data-language="other">one<br>two</codeblock>',
	)
	expect(codeBlocks).toHaveLength(2)
	expect(codeBlocks[1]).toMatchObject({ kind: "code", code: "one\ntwo" })

	// check the fallback for both cases
	for (const codeBlock of codeBlocks) {
		expect(codeBlock.kind).toBe("code")
		if (codeBlock.kind === "code") {
			expect(toCodeBlockTokens(codeBlock.code, codeBlock.language)).toEqual([{ content: codeBlock.code }])
		}
	}
})

test("lists and ordinary posts stay in one native rich text view", () => {
	for (const html of [
		"<p>Use <code>dose</code>.</p>",
		"<ol><li><codeblock><p>x</p></codeblock></li><li>Next</li></ol>",
	]) {
		expect(toNativeTopicPostBody(html)).toEqual([{ kind: "html", start: 0, html }])
	}
})

test("all supported languages keep the code intact and nested scopes inherit like web", () => {
	// keep entity and Unicode offsets intact in every grammar
	const code = 'const cup = "☕ < & >"\n\n  pour(cup)'
	for (const { value: codeLanguage } of CODE_BLOCK_LANGUAGES) {
		const codeTokens = toCodeBlockTokens(code, codeLanguage)
		expect(codeTokens.map((codeToken) => codeToken.content).join("")).toBe(code)
	}

	// resolve nested scopes and ignore unknown classes
	expect(toCodeBlockSyntaxColor("hljs-string hljs-subst hljs-keyword")).toBe("syntaxKeyword")
	expect(toCodeBlockSyntaxColor("hljs-string hljs-subst")).toBe("syntaxString")
	expect(toCodeBlockSyntaxColor("hljs-params")).toBeUndefined()
})

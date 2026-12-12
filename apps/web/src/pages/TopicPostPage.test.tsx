// The Topic Post keeps its reader markup and dimensions from the first server paint.
import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import { TOPIC_POST_PAGE_ELEMENTS } from "@/components/topicPost/topicPostPageElements"

test("the server renders a Topic Post's body with its stored markup at the rich text's line spacing", () => {
	// render a body with a heading and a paragraph, as the server does
	const { Body } = TOPIC_POST_PAGE_ELEMENTS
	const html = renderToStaticMarkup(
		<Body
			html="<h1>Start</h1><p>First <b>bold</b> line.</p>"
			bodyImageReports={[]}
			onBodyImageReportClosed={() => {}}
		/>,
	)

	// The heading, inline emphasis and paragraph survive at the reader's line spacing.
	expect(html).toContain('style="line-height:1.625"')
	expect(html).toContain("<h1>Start</h1><p>First <b>bold</b> line.</p>")
})

test("the initial article preserves image sizes and code while rejecting executable attributes", () => {
	const { Body } = TOPIC_POST_PAGE_ELEMENTS
	const html = renderToStaticMarkup(
		<Body
			html={
				'<img src="/a" width="100" height="80" onerror="bad()" /><img src="/b" width="30" height="20" /><codeblock data-language="js"><p>const a = 1</p></codeblock><script>bad()</script>'
			}
			bodyImageReports={[]}
			onBodyImageReportClosed={() => {}}
		/>,
	)
	expect(html).toContain('width="100" height="80"')
	expect(html).toContain('loading="eager"')
	expect(html).toContain('loading="lazy"')
	expect(html).toContain('<codeblock data-language="js"')
	expect(html).not.toContain("bad()")
})

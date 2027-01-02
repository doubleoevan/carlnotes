// tests for the text of an HTML page: what stays, what is left out, and that no page takes long to read
import { expect, test } from "bun:test"
import { htmlToMarkdown } from "./htmlToMarkdown"

test("headings, lists and lines keep their form, and no tag stays", () => {
	const documentHtml = `<H1 class="top">Kettle&nbsp;2</H1><p>The <b>whistle</b> is gone.<br>Use a lid.</p>
		<ul><li>One &amp; two</li><li>Three</li></ul><link rel="stylesheet" href="/a.css"><h3>1 < 2 & 3 > 2</h3>`
	expect(htmlToMarkdown(documentHtml)).toBe(
		"# Kettle 2\nThe whistle is gone.\nUse a lid.\n\n- One & two\n\n- Three\n\n### 1 < 2 & 3 > 2",
	)
})

test("comments, scripts and styles are left out with the tags in them", () => {
	const documentHtml = `One<!-- <p>old</p> --><script>if (a<b) { write("<nav>") }</script><style>p > a { color: red }</STYLE > two
		<!-->three<!--[if !IE]><!--> four<!--<![endif]-->`
	expect(htmlToMarkdown(documentHtml, ["nav"]).replace(/\s+/g, " ")).toBe("One two three four")

	// a script or a comment without an end takes the rest of the page
	expect(htmlToMarkdown("One<script>two<p>three</p>")).toBe("One")
	expect(htmlToMarkdown("One<!-- two<p>three</p>")).toBe("One")

	// a longer name does not end a script
	expect(htmlToMarkdown(`One<script>write("</scripture>two")</script >three`)).toBe("Onethree")
})

test("a closing bracket in the quoted value of an attribute does not end its tag", () => {
	expect(htmlToMarkdown(`<p title="1 > 0" class='[&>svg]:size-4'>One</p><a href = "/a>b">two</a>`)).toBe("One\ntwo")

	// a value without its end takes the rest of the page, as it does in a browser
	expect(htmlToMarkdown(`One<a href="/two>three</a>`)).toBe("One")
})

test("blocks and cells of a table never run together", () => {
	for (const [html, text] of [
		["<div>One<div>two</div>three</div>", "One\ntwo\nthree"],
		["One<hr>two<dl><dt>Three</dt><dd>four</dd></dl>", "One\ntwo\nThree\nfour"],
		["<tr><th>Old</th><th>New</th></tr><tr><td>boil</td><td>heat</td></tr>", "Old | New |\nboil | heat |"],
		// a mark keeps the text of a block inside it on its line
		["<ul><li><p>One</p></li><li><div>Two</div></li></ul><h2><div>Three</div></h2>", "- One\n\n- Two\n\n## Three"],
		// a line that ends in the page's own text gets no second end
		["One\n<div>two</div>", "One\ntwo"],
	] as const) {
		expect(htmlToMarkdown(html)).toBe(text)
	}
})

test("an omitted element is left out with everything inside it", () => {
	const omittedElementNames = ["nav", "svg", "form"]
	for (const [documentHtml, expectedText] of [
		["a<nav>b<nav>c</nav>d</nav>e", "a\ne"],
		["a<NAV><p>b</NAV>c", "a\nc"],
		// the end of an outer element also closes an omitted element without an end tag
		["<div>a<form>b</div><p>c</p>", "a\nc"],
		["a</svg>b", "ab"],
		// an empty drawing leaves nothing out
		['a<svg class="icon"/>b<svg><path d="1"/></svg>c', "abc"],
	] as const) {
		expect(htmlToMarkdown(documentHtml, omittedElementNames)).toBe(expectedText)
	}

	// an omitted heading leaves no mark, and an element without an end tag holds nothing
	expect(htmlToMarkdown("<h1>a</h1><p>b</p>", ["h1"])).toBe("b")
	expect(htmlToMarkdown("a<input>b", ["input"])).toBe("ab")
})

// the text that a hostile page repeats, and the text at its end
test.each([
	["<", ""],
	["<", "<li>"],
	["<a ", ""],
	["<a ", ">"],
	["<a>", "</b>"],
	["<div>", "</p>"],
	["<nav>", "</form>"],
	["<svg/>", ""],
	["<h1 ", "</h1>"],
	[`<a b="`, ""],
	["<a b=", "'>"],
	["<a = ", ">"],
	["<!--", ""],
	["<!--", ">"],
	["<script ", ""],
	["<script>", "</script"],
	["</script", ">"],
	["&", ";"],
	["&#1", ""],
	["\n \n", ">"],
])("a page of 3 MB with many %j and then many %j is read in less than three seconds", (repeatedText, endingText) => {
	const documentHtml =
		repeatedText.repeat(1_500_000 / repeatedText.length) +
		(endingText ? endingText.repeat(1_500_000 / endingText.length) : "")
	const startedAt = performance.now()
	htmlToMarkdown(documentHtml, ["nav", "svg", "form"])
	expect(performance.now() - startedAt).toBeLessThan(3_000)
})

// the topic widget's copy dialog through the web's elements: the theme above the live widget, it opens on Auto and HTML,
// a theme change rewrites the preview and the shown format, and Copy confirms only a copy the clipboard took
import { expect, test } from "bun:test"
import { TopicWidgetDialog, type TopicWidgetDialogElements } from "@carlnotes/core/components/TopicWidgetDialog"
import { act } from "react"
import { renderTestHook } from "@/lib/hookTestHarness"
import { TOPIC_WIDGET_DIALOG_ELEMENTS } from "./TopicWidgetShareDialog"

// the dialog inline, without a portal, with a clipboard that takes a copy only while isClipboardWritable is true
let isClipboardWritable = false
const copiedTexts: string[] = []
const ELEMENTS: TopicWidgetDialogElements = {
	...TOPIC_WIDGET_DIALOG_ELEMENTS,
	Frame: ({ title, description, children }) => (
		<div>
			<h2>{title}</h2>
			<p>{description}</p>
			{children}
		</div>
	),
	copyToClipboard: async (text) => {
		copiedTexts.push(text)
		return isClipboardWritable
	},
}

test("the dialog opens on Auto and HTML, follows the theme, and confirms a copy the clipboard took", async () => {
	const view = await renderTestHook(
		() => null,
		() => <TopicWidgetDialog topic={{ id: "topic-1", name: "Espresso" }} elements={ELEMENTS} onClose={() => {}} />,
	)
	try {
		// click the tab or button with a label
		const press = (label: string) =>
			act(async () =>
				[...view.container.querySelectorAll("button")].find((button) => button.textContent === label)?.click(),
			)
		const snippet = (): string => view.container.querySelector("pre")?.textContent ?? ""
		const previewSource = (): string | null => view.container.querySelector("iframe")?.getAttribute("src") ?? null

		// the live widget on this app's origin, below the theme row
		const preview = view.container.querySelector("iframe")
		expect(preview?.getAttribute("title")).toBe("Espresso on CarlNotes")
		expect(previewSource()).toBe("/embed/topics/topic-1")
		const html = view.container.innerHTML
		expect(html.indexOf('aria-label="Theme"')).toBeLessThan(html.indexOf("<iframe"))

		// the line, and the Auto HTML with no theme in its url
		expect(view.container.textContent).toContain("Put Espresso on your site. Carl keeps it fresh after every brew.")
		expect(snippet()).toStartWith(
			'<iframe src="https://carlnotes.com/embed/topics/topic-1" title="Espresso on CarlNotes"',
		)

		// Dark rewrites the HTML, and the Embed URL and the Prompt keep Dark
		await press("Dark")
		expect(previewSource()).toBe("/embed/topics/topic-1?theme=dark")
		expect(snippet()).toContain("/embed/topics/topic-1?theme=dark")
		await press("Embed URL")
		expect(snippet()).toBe("https://carlnotes.com/embed/topics/topic-1?theme=dark")
		await press("Prompt")
		expect(snippet()).toContain("?theme=dark")

		// a rejected copy confirms nothing, and a written copy confirms
		await press("Copy")
		expect(view.container.textContent).not.toContain("Copied")
		isClipboardWritable = true
		await press("Copy")
		expect(copiedTexts.at(-1)).toBe(snippet())
		expect(view.container.textContent).toContain("Copied")

		// another theme's text was never copied, so the button asks to copy it
		await press("Light")
		expect(view.container.textContent).not.toContain("Copied")
	} finally {
		await view.close()
	}
})

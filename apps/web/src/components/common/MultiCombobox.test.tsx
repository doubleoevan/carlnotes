// multi combobox tests: a labeled trigger takes the id that its field label names, and its own text describes it

import { expect, test } from "bun:test"
import { useCombobox } from "@carlnotes/core/hooks/useCombobox"
import { act } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { renderTestHook } from "@/lib/hookTestHarness"
import { MultiCombobox } from "./MultiCombobox"

// the trigger's id ties it to a field label, and the placeholder or selected count describes it
test("a labeled trigger takes its id and is described by its text", () => {
	const html = renderToStaticMarkup(
		<MultiCombobox id="team-topics" options={[]} values={[]} onUpdateValues={() => {}} placeholder="pick topics…" />,
	)
	const describedById = html.match(/aria-describedby="([^"]+)"/)?.[1]
	expect(html).toContain('id="team-topics"')
	expect(describedById).toBeDefined()
	expect(html).toContain(`<span id="${describedById}"`)
	expect(html).toContain("pick topics…")
})

// a trigger with no field label is named by its own text, so it has no description
test("an unlabeled trigger has no description", () => {
	const html = renderToStaticMarkup(<MultiCombobox options={[]} values={[]} onUpdateValues={() => {}} />)
	expect(html).not.toContain("aria-describedby")
})

test("a single repository replaces the previous pick, clears the filter and closes the list", async () => {
	const options = [
		{ value: "a", label: "org/web" },
		{ value: "b", label: "org/api · Private" },
	]
	let values = ["a"]
	const harness = await renderTestHook(() =>
		useCombobox({
			options,
			values,
			placeholder: "Choose a repository",
			isSingleSelect: true,
			onUpdateValues: (next) => {
				values = next
			},
		}),
	)
	try {
		// Filtering keeps the original selection until another repository is picked.
		act(() => {
			harness.read().setOpen(true)
			harness.read().setFilter(" API ")
		})
		expect(harness.read().shownOptions).toEqual(options.slice(1))
		expect(harness.read().triggerLabel).toBe("org/web")
		act(() => harness.read().chooseOption("b"))
		expect(values).toEqual(["b"])
		expect(harness.read().triggerLabel).toBe("org/api · Private")
		expect(harness.read().isOpen).toBe(false)
		expect(harness.read().filter).toBe("")
	} finally {
		await harness.close()
	}
})

test("multiple choices still toggle in place", async () => {
	let values = ["a"]
	const harness = await renderTestHook(() =>
		useCombobox({
			options: [
				{ value: "a", label: "A" },
				{ value: "b", label: "B" },
			],
			values,
			placeholder: "Teams",
			isSingleSelect: false,
			onUpdateValues: (next) => {
				values = next
			},
		}),
	)
	try {
		// Multiple selection keeps the options open until the reader closes them.
		act(() => harness.read().setOpen(true))
		act(() => harness.read().chooseOption("b"))
		expect(values).toEqual(["a", "b"])
		await harness.render()
		expect(harness.read().isOpen).toBe(true)
		act(() => harness.read().chooseOption("a"))
		expect(values).toEqual(["b"])
	} finally {
		await harness.close()
	}
})

// reduced motion stops every entrance and exit that the primitives play
import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Window } from "happy-dom"

const ANIMATIONS_CSS = readFileSync(join(import.meta.dir, "animations.css"), "utf8")
const PRIMITIVES_DIR = join(import.meta.dir, "components/primitives")

// a dialog's entrance class has a data-[state=open]: prefix, so a plain .animate-in selector never matches it
test("the reduced-motion rule matches every entrance and exit class in the primitives", () => {
	// the selectors of the first reduced-motion rule, which sets animation to none
	const reducedMotionCss = ANIMATIONS_CSS.split("@media (prefers-reduced-motion: reduce) {")[1] ?? ""
	const stillSelector = (reducedMotionCss.split("{")[0] ?? "").replace(/\/\*[\s\S]*?\*\//, "").trim()

	// each entrance and exit class in the primitives, with its prefix
	const primitivesSource = readdirSync(PRIMITIVES_DIR)
		.map((fileName) => readFileSync(join(PRIMITIVES_DIR, fileName), "utf8"))
		.join("\n")
	const motionClasses = new Set(primitivesSource.match(/[^\s"'`]*animate-(?:in|out)(?![\w-])/g))
	expect(motionClasses.size).toBeGreaterThan(0)

	// an element with each class matches the rule
	const element = new Window().document.createElement("div")
	for (const motionClass of motionClasses) {
		element.className = motionClass
		expect(element.matches(stillSelector), motionClass).toBe(true)
	}
})

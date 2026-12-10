import { expect, test } from "bun:test"
import { toTopicImageUrls } from "@carlnotes/contracts/topicImages"
import { TopicImage, type TopicImageElements } from "./TopicImage"

// the elements a test tells apart by identity, and a topic's image at the list size
const elements: TopicImageElements = {
	Box: () => null,
	InspectionBadge: () => null,
	Image: () => null,
	Placeholder: () => null,
}
const props = { size: "list" as const, name: "Chens", elements }

test("a topic with no image shows the placeholder at the size, in a box with no name", () => {
	const box = TopicImage({ ...props, image: null })
	expect(box.type).toBe(elements.Box)
	expect(box.props.label).toBe("")
	expect(box.props.children[0].type).toBe(elements.Placeholder)
	expect(box.props.children[0].props).toEqual({ size: "list" })
})

test("a topic with an image shows the size's files in a named box, with no placeholder", () => {
	const image = toTopicImageUrls("t1", "hash")
	const box = TopicImage({ ...props, image })
	expect(box.props.label).toBe("Image of Chens")
	expect(box.props.children[0].type).toBe(elements.Image)
	expect(box.props.children[0].props).toMatchObject({ ...image.list, alt: "Image of Chens" })
})

test("inspection images identify their type even when the pill shows only the icon", () => {
	// The two compact placements keep the same accessible name as the full card.
	const topic = { ...props, inspectionKind: "quality" as const, image: toTopicImageUrls("t1", "hash") }
	const full = TopicImage(topic)
	const compact = TopicImage({ ...topic, isInspectionIconOnly: true })
	expect(full.props.children[1].props.label).toBe("Code Quality")
	expect(compact.props.children[1].type).toBe(elements.InspectionBadge)
	expect(compact.props.children[1].props.label).toBeUndefined()
	expect(compact.props.label).toBe("Image of Chens, Code Quality")
	expect(TopicImage({ ...props, image: null }).props.children[1]).toBeFalsy()
})

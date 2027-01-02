import { expect, test } from "bun:test"
import { toTopicImageUrls } from "@carlnotes/contracts/topicImages"
import { TopicImage, type TopicImageElements, toTopicMediaBadge } from "./TopicImage"

// the elements a test tells apart by identity, and a topic's image at the list size
const elements: TopicImageElements = {
	Box: () => null,
	TopicMediaBadge: () => null,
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
	const inspectionImageProps = { ...props, topic: { inspectionKind: "quality" }, image: toTopicImageUrls("t1", "hash") }
	const full = TopicImage(inspectionImageProps)
	const compact = TopicImage({ ...inspectionImageProps, isBadgeIconOnly: true })
	expect(full.props.children[1].props.label).toBe("Code Quality")
	expect(compact.props.children[1].type).toBe(elements.TopicMediaBadge)
	expect(compact.props.children[1].props.label).toBeUndefined()
	expect(compact.props.label).toBe("Image of Chens, Code Quality")
	expect(TopicImage({ ...props, image: null }).props.children[1]).toBeFalsy()
})

test.each([
	{ topic: { packageSkill: { registry: "pypi", name: "django" } }, badgeIcon: "cpuAi", badgeLabel: "Skill" },
	{ topic: { topicKind: "releases" }, badgeIcon: "rocket", badgeLabel: "Releases" },
] as const)(
	"$badgeLabel images keep the accessible label and leave result thumbnails clear",
	({ topic, badgeIcon, badgeLabel }) => {
		// Cover an ordinary thumbnail, a list image, and the compact page-size files in rows and headers.
		const image = toTopicImageUrls("t1", "hash")
		for (const size of ["thumbnail", "list", "page"] as const) {
			const box = TopicImage({ ...props, size, image, topic, isBadgeIconOnly: size !== "thumbnail" })
			expect(box.props.label).toBe(`Image of Chens, ${badgeLabel}`)
			expect(box.props.children[0].props.alt).toBe(box.props.label)
			if (size === "thumbnail") {
				expect(box.props.children[1]).toBeFalsy()
			} else {
				expect(box.props.children[1].type).toBe(elements.TopicMediaBadge)
				expect(box.props.children[1].props).toMatchObject({ icon: badgeIcon, label: undefined })
			}
		}
	},
)

test("large Skill images and video use the same labelled badge, including before the image loads", () => {
	// Preserve ordinary and Inspection media and show only one badge if a record has both markers.
	const packageSkill = { registry: "npm" as const, name: "hono" }
	const full = TopicImage({ ...props, size: "page", image: null, topic: { packageSkill } })
	expect(full.props.label).toBe("Image of Chens, Skill")
	expect(full.props.children[1].props).toEqual({ icon: "cpuAi", label: "Skill" })
	expect(toTopicMediaBadge({ packageSkill })).toEqual(full.props.children[1].props)
	expect(toTopicMediaBadge({ packageSkill, inspectionKind: "quality" })).toEqual({
		icon: "inspection",
		label: "Code Quality",
	})
	expect(toTopicMediaBadge({ packageSkill: null })).toBeNull()
})

test("small result images stay clear with either Topic kind even if an icon is requested", () => {
	// Check both real artwork and the loading placeholder on the shared web and native path.
	for (const image of [null, toTopicImageUrls("t1", "hash")]) {
		const thumbnail = { ...props, size: "thumbnail" as const, isBadgeIconOnly: true, image }
		const skill = TopicImage({ ...thumbnail, topic: { packageSkill: { registry: "npm", name: "zod" } } })
		const inspection = TopicImage({ ...thumbnail, topic: { inspectionKind: "upgrades" } })
		expect(skill.props.children[1]).toBeFalsy()
		expect(inspection.props.children[1]).toBeFalsy()
		expect(skill.props.label).toBe("Image of Chens, Skill")
	}
})

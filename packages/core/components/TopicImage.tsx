// the topic image at one size: the box from the contract, the background until the file loads, the 1x and 2x files,
// and the coffee mug in their place if a file fails to load

import type { TopicImageSize } from "@carlnotes/contracts/enums"
import type { TopicCard } from "@carlnotes/contracts/home"
import { toInspectionBadgeLabel } from "@carlnotes/contracts/inspectionKinds"
import type { TopicImageUrls } from "@carlnotes/contracts/topicImages"
import { cn } from "@carlnotes/nightshift/classNames"
import { topicImageBoxVariants, topicImageClasses } from "@carlnotes/nightshift/components/topic-image"
import type { ComponentType, ReactNode } from "react"

// the files one size has, which the platform's image element loads at its own density, and what it shows in their
// place if a file fails to load
export type TopicImageFileProps = {
	url: string
	url2x: string
	alt: string
	className: string
	fallback: ReactNode
	priority?: boolean
}

// the platform's box, image, and placeholder elements. the box has the contract's classes and the accessible
// name, and the placeholder is the coffee mug a box with no file shows at the size
export type TopicImageElements = {
	Box: ComponentType<{ className: string; label: string; children?: ReactNode }>
	Image: ComponentType<TopicImageFileProps>
	TopicMediaBadge: ComponentType<{ kind: "skill" | "inspection"; label?: string; isTopicVideo?: boolean }>
	Placeholder: ComponentType<{ size: TopicImageSize }>
}

// the topic's image urls, null while the topic has no image to show, the size to show, the topic's name for the alt
// text, and the classes the placement adds to the box
export type TopicImageProps = {
	inspectionKind?: TopicCard["inspectionKind"]
	packageSkill?: TopicCard["packageSkill"]
	isBadgeIconOnly?: boolean
	image: TopicImageUrls | null
	size: TopicImageSize
	name: string
	priority?: boolean
	className?: string
}

/** Keep the same kind, icon and spoken label on a Topic image and its videos. */
export function toTopicMediaBadge({
	inspectionKind,
	packageSkill,
}: Pick<TopicImageProps, "inspectionKind" | "packageSkill">) {
	const label = toInspectionBadgeLabel(inspectionKind)
	if (label) {
		return { kind: "inspection" as const, label }
	}
	return packageSkill ? { kind: "skill" as const, label: "Skill" } : null
}

/**
 * Shows a topic's image at the size, or the coffee mug on the muted background while the topic has no image to show:
 * its first image is rendering, or its uploaded image is waiting for its check. A file that fails to load, such as a
 * non-public image whose signed url has expired, shows the coffee mug in its place.
 */
export function TopicImage({
	image,
	inspectionKind,
	packageSkill,
	isBadgeIconOnly,
	size,
	name,
	priority,
	className,
	elements: { Box, Image, Placeholder, TopicMediaBadge },
}: TopicImageProps & {
	elements: TopicImageElements
}) {
	// the size's files, which the platform loads at 1x or 2x with the mug as the fallback for a failed load. a failed
	// file keeps the box's name, so the box shows the mug without the loading pulse
	const files = image?.[size] ?? null
	const badge = toTopicMediaBadge({ inspectionKind, packageSkill })
	const label = badge ? `Image of ${name}, ${badge.label}` : `Image of ${name}`
	// Leave the entire 48 by 32 image visible in Brews News, search and the calendar.
	const showBadge = size !== "thumbnail" && badge !== null
	return (
		<Box className={cn(topicImageBoxVariants({ size }), className)} label={files || badge ? label : ""}>
			{files ? (
				<Image
					priority={priority}
					url={files.url}
					url2x={files.url2x}
					alt={label}
					className={topicImageClasses.image}
					fallback={<Placeholder size={size} />}
				/>
			) : (
				<Placeholder size={size} />
			)}
			{showBadge && <TopicMediaBadge kind={badge.kind} label={isBadgeIconOnly ? undefined : badge.label} />}
		</Box>
	)
}

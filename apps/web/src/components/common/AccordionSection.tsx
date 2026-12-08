import { cn } from "@carlnotes/nightshift/classNames"
import type { LucideIcon } from "lucide-react"
import type { MouseEvent, ReactNode } from "react"
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/primitives/accordion"
import { RAIL_TEXT_INSET, SKELETON_SHAPE_CLASS } from "@/lib/styleClasses"

// the title's classes that let the count sit right after it from a screen width up, while the section is open: the
// title stops filling the row. a closed section keeps its count at the far right
const COUNT_BESIDE_TITLE_CLASSES = {
	base: "group-data-[state=open]:flex-initial",
	sm: "sm:group-data-[state=open]:flex-none",
	lg: "lg:group-data-[state=open]:flex-none",
}

/**
 * Renders a section with a display title and an optional count. Closed sections keep the count at the right edge.
 */
export function AccordionSection({
	value,
	title,
	icon: TitleIcon,
	countLabel,
	countBesideTitleFrom,
	titleAside,
	isContentKept,
	isLoading,
	onTriggerClick,
	children,
}: {
	// the accordion's own key for this section
	value: string
	title: ReactNode
	// the icon before the title
	icon?: LucideIcon
	// the section's count, such as "6 topics", or nothing until it is known
	countLabel?: string
	// the breakpoint where an open section puts its count beside the title. base applies at every width
	countBesideTitleFrom?: keyof typeof COUNT_BESIDE_TITLE_CLASSES
	// what sits right of the title row, such as a button, where a click never opens or closes the section
	titleAside?: ReactNode
	// whether the content stays in the html while closed, for a crawler or for content that holds its own state
	isContentKept?: boolean
	// whether the section is a page's loading state, which shows a placeholder for its title and its count
	isLoading?: boolean
	onTriggerClick?: (event: MouseEvent<HTMLButtonElement>) => void
	children: ReactNode
}) {
	// keep the whole row clickable when the title and count sit together
	const trigger = (
		<AccordionTrigger
			onClick={onTriggerClick}
			disabled={isLoading}
			aria-label={isLoading ? "Loading" : undefined}
			className="group pb-1"
		>
			{/* the title, or its placeholder on the title's own line */}
			<span
				className={cn(
					"font-display flex flex-1 items-center gap-2 text-xl",
					countBesideTitleFrom && COUNT_BESIDE_TITLE_CLASSES[countBesideTitleFrom],
				)}
			>
				{!isLoading && TitleIcon && <TitleIcon aria-hidden="true" className="size-5 shrink-0" />}
				{isLoading ? <span className={cn(SKELETON_SHAPE_CLASS, "inline-block h-5 w-40 align-middle")} /> : title}
			</span>
			{/* the count or its loading placeholder */}
			{isLoading ? (
				<span className={cn(SKELETON_SHAPE_CLASS, "h-4 w-16", RAIL_TEXT_INSET)} />
			) : (
				countLabel && (
					<span
						className={cn(
							"text-muted-foreground text-sm",
							RAIL_TEXT_INSET,
							// Align the smaller count with the handwritten title and reclaim the rail inset on narrow screens.
							countBesideTitleFrom === "base" &&
								"whitespace-nowrap group-data-[state=open]:ml-1 group-data-[state=open]:mr-0 group-data-[state=open]:translate-y-0.5",
						)}
					>
						{countLabel}
					</span>
				)
			)}
		</AccordionTrigger>
	)
	return (
		<AccordionItem value={value}>
			{titleAside ? (
				<div className="flex items-center gap-2 [&>:first-child]:flex-1">
					{trigger}
					{titleAside}
				</div>
			) : (
				trigger
			)}
			<AccordionContent forceMount={isContentKept || undefined}>{children}</AccordionContent>
		</AccordionItem>
	)
}

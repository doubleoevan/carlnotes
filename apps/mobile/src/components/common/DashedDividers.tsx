import { cn } from "@carlnotes/nightshift/classNames"
import { Children, isValidElement, type ReactNode } from "react"
import { View } from "react-native"

/**
 * Draws a dashed line between each two of its children, as the web's dashed divide classes do. A padded list gives each
 * child the section's padding at a line, and none above the first or below the last.
 */
export function DashedDividers({ children, isPadded = false }: { children: ReactNode; isPadded?: boolean }) {
	// the children that render something, which a false or a null is not
	const blocks = Children.toArray(children)
	return (
		<>
			{blocks.map((block, i) => (
				<View
					key={isValidElement(block) ? block.key : String(block)}
					className={cn(
						i > 0 && "border-t border-dashed border-separator-strong",
						isPadded && i > 0 && "pt-3",
						isPadded && i < blocks.length - 1 && "pb-3",
					)}
				>
					{block}
				</View>
			))}
		</>
	)
}

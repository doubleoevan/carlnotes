import { cn } from "@carlnotes/nightshift/classNames"
import { typeRoles } from "@carlnotes/nightshift/typography"
import { ActivityIndicator, View } from "react-native"
import { ShimmerText } from "@/components/common/ShimmerText"
import { Text } from "@/components/primitives/text"
import { CoffeeMug } from "./CoffeeMug"

/**
 * Shows native loading progress with Nightshift's display font and trailing dots.
 */
export function CoffeeLoading({
	label,
	className,
	isSmall = false,
}: {
	label?: string
	className?: string
	isSmall?: boolean
}) {
	// custom status lines keep their compact native progress indicator
	const textClass = isSmall ? typeRoles.caption.className : typeRoles.body.className
	return (
		<View
			className={cn("flex-row items-center justify-center gap-2", className)}
			accessibilityLiveRegion="polite"
			accessibilityState={{ busy: true }}
		>
			{label === undefined ? (
				<>
					<CoffeeMug isLoading className="text-foreground" size={isSmall ? 20 : 32} />
					<View className="relative top-0.5 shrink">
						<ShimmerText
							className={isSmall ? "font-display text-sm" : typeRoles.sectionHeading.className}
							isHighlighted
						>
							Steeping…
						</ShimmerText>
					</View>
				</>
			) : (
				<>
					<ActivityIndicator size="small" />
					<Text className={cn("shrink font-display text-muted-foreground", textClass)}>{label}...</Text>
				</>
			)}
		</View>
	)
}

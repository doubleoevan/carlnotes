// a standalone link with the launch icon after its label
import { cn } from "@carlnotes/nightshift/classNames"
import { ExternalLink } from "lucide-react-native"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { AnchorLink, type AnchorLinkProps } from "./AnchorLink"

/**
 * Links to a web page, which opens in the app's browser, or to a screen of the app.
 */
export function LaunchLink({
	label,
	className,
	...props
}: Omit<AnchorLinkProps, "children" | "accessibilityLabel" | "asChild" | "hitSlop"> & { label: string }) {
	return (
		<AnchorLink
			{...props}
			accessibilityLabel={label}
			hitSlop={toTouchTargetHitSlop(20)}
			className={cn("max-w-full shrink-0 flex-row items-center gap-1 self-start active:opacity-75", className)}
		>
			<Text className="shrink text-sm text-link">{label}</Text>
			<Icon as={ExternalLink} className="size-3 text-link" accessible={false} />
		</AnchorLink>
	)
}

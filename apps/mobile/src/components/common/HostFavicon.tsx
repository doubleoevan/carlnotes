// the host favicon in its round chip, or the globe if the host has none or the icon fails
import { toApiUrl } from "@carlnotes/client/apiClient"
import { useRecyclingState } from "@shopify/flash-list"
import { Image } from "expo-image"
import { Globe } from "lucide-react-native"
import { View } from "react-native"
import { Icon } from "@/components/primitives/icon"

/**
 * Renders a host's favicon in the web's round chip, or the globe if the host has none or the icon fails. A failed
 * icon resets when FlashList reuses its cell for another image.
 */
export function HostFavicon({ faviconPath }: { faviconPath: string | null }) {
	const [hasImageError, setHasImageError] = useRecyclingState(false, [faviconPath])
	return (
		<View className="size-[18px] shrink-0 items-center justify-center rounded-full border border-hero bg-card dark:border-white dark:bg-white">
			{faviconPath && !hasImageError ? (
				<Image
					source={{ uri: toApiUrl(faviconPath) }}
					recyclingKey={faviconPath}
					style={{ width: 12, height: 12 }}
					contentFit="contain"
					onError={() => setHasImageError(true)}
					accessible={false}
				/>
			) : (
				<Icon as={Globe} className="size-3 text-muted-foreground dark:text-neutral-600" />
			)}
		</View>
	)
}

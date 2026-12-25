// the mobile implementation of the app's toast host: sonner-native's Toaster in the color mode the app draws in, with
// the web Toaster's position, close button and rich colors, and the app's sans font on the title and description
import { fontFamilies } from "@carlnotes/nightshift/typography"
import { Toaster as SonnerToaster } from "sonner-native"
import { useColorMode } from "@/theme"

// the app's sans font on each line of a toast
const fontFamily = fontFamilies.sans.name

/**
 * Renders the app's toast host, mounted once in the root layout.
 */
export function Toaster() {
	// follow the app's color mode, so a theme toggle restyles the toasts
	const colorMode = useColorMode()

	// toasts drop from the top, themed to match the app
	return (
		<SonnerToaster
			theme={colorMode}
			position="top-center"
			richColors
			closeButton
			toastOptions={{
				titleStyle: { fontFamily },
				descriptionStyle: { fontFamily },
				actionButtonTextStyle: { fontFamily },
			}}
		/>
	)
}

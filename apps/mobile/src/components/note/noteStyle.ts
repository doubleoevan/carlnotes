import { colors } from "@carlnotes/nightshift/colors"
import { NOTE_BODY_LEADING, toNoteHtmlStyle } from "@carlnotes/nightshift/noteHtmlStyle"
import { fontFamilies, typeRoles } from "@carlnotes/nightshift/typography"
import { toPixels } from "@carlnotes/nightshift/units"
import { Platform } from "react-native"
import { useColorMode } from "@/theme"

// Use the same system monospace face for inline and block code.
export const CODE_FONT_FAMILY = Platform.OS === "ios" ? "Menlo" : "monospace"

/**
 * Resolves the same note typography and palette as web into native editor styles.
 */
export function useNoteStyle(): {
	htmlStyle: ReturnType<typeof toNoteHtmlStyle>
	placeholderColor: string
	bodyStyle: { fontFamily: string; fontSize: number; lineHeight: number; color: string }
} {
	const colorMode = useColorMode()
	const palette = {
		foreground: colors.foreground[colorMode],
		mutedForeground: colors.mutedForeground[colorMode],
		muted: colors.muted[colorMode],
		border: colors.border[colorMode],
		link: colors.link[colorMode],
		primary: colors.primary[colorMode],
	}
	return {
		htmlStyle: toNoteHtmlStyle(palette),
		placeholderColor: palette.mutedForeground,
		bodyStyle: {
			fontFamily: fontFamilies.sans.name,
			fontSize: toPixels(typeRoles.body.fontSizeRem),
			lineHeight: toPixels(typeRoles.body.fontSizeRem) * NOTE_BODY_LEADING,
			color: palette.foreground,
		},
	}
}

import { isCodeBlockLanguage } from "@carlnotes/contracts/codeBlockLanguages"
import { colors } from "@carlnotes/nightshift/colors"
import { useEffect, useMemo, useState } from "react"
import { Text as NativeText, View } from "react-native"
import { CODE_FONT_FAMILY, useNoteStyle } from "@/components/note/noteStyle"
import { Text } from "@/components/primitives/text"
import { useColorMode } from "@/theme"

type CodeBlockColors = typeof import("@carlnotes/core/lib/codeBlockColors")

/**
 * Draws one native text selection across all the runs in a Topic Post, chat reply or Fix Prompt.
 * Only a Topic Post can request automatic detection by passing a null language.
 */
export function CodeBlock({
	code,
	language,
	isSelectable = true,
	hasLineNumbers = false,
}: {
	code: string
	language: string | null
	isSelectable?: boolean
	hasLineNumbers?: boolean
}) {
	// Load grammars on demand and leave the original text visible during a slow or failed load.
	const [codeBlockColors, setCodeBlockColors] = useState<CodeBlockColors | null>(null)
	const canHighlightCode = language === null || isCodeBlockLanguage(language)
	useEffect(() => {
		if (canHighlightCode) {
			void import("@carlnotes/core/lib/codeBlockColors").then(setCodeBlockColors).catch(() => {})
		}
	}, [canHighlightCode])

	// Keep each run through theme switches and wrap code within the available width.
	const { bodyStyle } = useNoteStyle()
	const colorMode = useColorMode()
	const codeTokens = useMemo(
		() => codeBlockColors?.toCodeBlockTokens(code, language),
		[codeBlockColors, code, language],
	)
	const codeTextSize = hasLineNumbers ? { fontSize: 14, lineHeight: 22 } : bodyStyle
	const codeTextStyle = { ...codeTextSize, fontFamily: CODE_FONT_FAMILY }
	const [lineNumbers, setLineNumbers] = useState("")
	const codeText = (
		<Text
			selectable={isSelectable}
			style={codeTextStyle}
			className={hasLineNumbers ? "flex-1" : undefined}
			onTextLayout={
				hasLineNumbers
					? ({ nativeEvent }) => {
							// Leave wrapped continuations blank and keep line numbers out of the selection.
							let lineNumber = 0
							const lineLabels = nativeEvent.lines.map((_textLine, lineIndex) => {
								const isLineStart = lineIndex === 0 || nativeEvent.lines[lineIndex - 1]?.text.endsWith("\n")
								return isLineStart ? String(++lineNumber) : ""
							})
							setLineNumbers(lineLabels.join("\n"))
						}
					: undefined
			}
		>
			{codeTokens?.map(({ content: tokenText, className }, tokenIndex) => {
				const syntaxColor = codeBlockColors?.toCodeBlockSyntaxColor(className)
				return syntaxColor ? (
					// biome-ignore lint/suspicious/noArrayIndexKey: each range occupies a fixed position in the read-only code
					<NativeText key={tokenIndex} style={{ color: colors[syntaxColor][colorMode] }}>
						{tokenText}
					</NativeText>
				) : (
					tokenText
				)
			}) ?? code}
		</Text>
	)
	if (!hasLineNumbers) {
		return codeText
	}
	return (
		<View className="flex-row gap-3">
			<Text
				accessible={false}
				importantForAccessibility="no"
				style={codeTextStyle}
				className="min-w-4 text-right text-muted-foreground/70"
			>
				{lineNumbers}
			</Text>
			{codeText}
		</View>
	)
}

// the word between two ways to do one thing, centered between two lines across the width
import { View } from "react-native"
import { Text } from "@/components/primitives/text"
import { toTypeRoleStyle } from "@/typeRoleStyles"

/**
 * Shows a label centered between two thin lines, muted, or larger and bold in the text's color if emphasized.
 */
export function OrDivider({ label, isEmphasized = false }: { label: string; isEmphasized?: boolean }) {
	return (
		<View className="flex-row items-center gap-3">
			<View className="h-px flex-1 bg-muted-foreground/40" />
			{isEmphasized ? (
				<Text className="text-lg font-bold">{label}</Text>
			) : (
				<Text style={toTypeRoleStyle("label")} className="text-muted-foreground">
					{label}
				</Text>
			)}
			<View className="h-px flex-1 bg-muted-foreground/40" />
		</View>
	)
}

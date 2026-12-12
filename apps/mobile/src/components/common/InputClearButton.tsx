// the × at the right of a text field that clears it, as the search bar and the Topic Post link field draw it
import { X } from "lucide-react-native"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"

/**
 * Renders the × that clears a text field, named for a screen reader by its label.
 */
export function InputClearButton({ label, onClear }: { label: string; onClear: () => void }) {
	return (
		<Button variant="ghost" size="icon" accessibilityLabel={label} onPress={onClear}>
			<Icon as={X} className="size-4 text-muted-foreground" />
		</Button>
	)
}

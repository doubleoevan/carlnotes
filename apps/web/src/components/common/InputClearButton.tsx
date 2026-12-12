// the × at the right of a text field that clears it, as the search bar and the Topic Post link field draw it
import { X } from "lucide-react"

/**
 * Renders the × that clears a text field, named for a screen reader by its label.
 */
export function InputClearButton({ label, onClear }: { label: string; onClear: () => void }) {
	return (
		<button
			type="button"
			onClick={onClear}
			aria-label={label}
			className="text-muted-foreground hover:text-foreground grid size-8 shrink-0 place-items-center rounded-md"
		>
			<X className="size-4" />
		</button>
	)
}

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/primitives/dialog"
import { Textarea } from "@/components/primitives/textarea"
import { saveUncopiedText, useUncopiedText } from "@/stores/uncopiedTextStore"

/**
 * The dialog that shows a text that the browser refused to copy. The text is selected, so that the user copies it by
 * hand. The app mounts the dialog once, and nothing shows until a copy is refused.
 */
export function UncopiedTextDialog() {
	const uncopiedText = useUncopiedText()
	if (uncopiedText === null) {
		return null
	}
	return (
		<Dialog open onOpenChange={(isDialogOpen) => !isDialogOpen && saveUncopiedText(null)}>
			<DialogContent className="sm:max-w-md">
				<DialogTitle>That didn’t copy</DialogTitle>
				<DialogDescription>
					Your browser blocked it. The text below is selected. Tap it and choose Copy, or copy it with your keyboard.
				</DialogDescription>
				<Textarea
					readOnly
					autoFocus
					aria-label="Text to copy"
					value={uncopiedText}
					onFocus={(event) => event.currentTarget.select()}
					className="max-h-72 wrap-anywhere"
				/>
			</DialogContent>
		</Dialog>
	)
}

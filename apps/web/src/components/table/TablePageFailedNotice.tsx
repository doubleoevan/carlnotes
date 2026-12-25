import { Button } from "@/components/primitives/button"

/**
 * Renders the line over a table whose page failed to load, with its Try again button.
 */
export function TablePageFailedNotice({
	message,
	retryLabel,
	onRetry,
}: {
	message: string
	retryLabel: string
	onRetry: () => void
}) {
	return (
		<p role="alert">
			{message}{" "}
			<Button variant="link" className="ml-1 h-auto p-0" aria-label={retryLabel} onClick={onRetry}>
				Try again
			</Button>
		</p>
	)
}

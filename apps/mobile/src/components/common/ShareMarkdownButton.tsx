import { showClientError } from "@carlnotes/client/apiClient"
import { Share as ShareIcon } from "lucide-react-native"
import { useRef, useState } from "react"
import { Share } from "react-native"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"

/**
 * Opens the native share sheet with the same Markdown as Copy, preserving its parent sheet on every outcome.
 */
export function ShareMarkdownButton({ markdown, isCode = false }: { markdown: string; isCode?: boolean }) {
	// a native share is modal, but it never changes the Finding's lifetime or feedback state
	const pendingRef = useRef(false)
	const [isPending, setIsPending] = useState(false)
	async function handleShare(): Promise<void> {
		if (pendingRef.current) {
			return
		}
		pendingRef.current = true
		setIsPending(true)
		try {
			await Share.share({ message: markdown, title: isCode ? "Code" : "Carl's notes" })
		} catch {
			showClientError("That didn't share. Try again.")
		} finally {
			pendingRef.current = false
			setIsPending(false)
		}
	}
	return (
		<Button
			variant={isCode ? "ghost" : "outline"}
			size="icon"
			hasFullTouchTarget
			className={isCode ? undefined : "bg-card/90"}
			accessibilityLabel={isCode ? "Share code" : "Share Markdown"}
			disabled={isPending}
			onPress={() => void handleShare()}
		>
			<Icon as={ShareIcon} className="size-4 text-muted-foreground" />
		</Button>
	)
}

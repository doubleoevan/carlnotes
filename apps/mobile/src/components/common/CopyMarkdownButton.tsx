import {
	type CopyMarkdownControlProps,
	CopyMarkdownButton as SharedCopyMarkdownButton,
} from "@carlnotes/core/components/CopyMarkdownButton"
import { Check, Copy } from "lucide-react-native"
import { copyText } from "@/clipboard"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"

/**
 * Copies note Markdown from the scrollbox corner with an accessible confirmation.
 */
export function CopyMarkdownButton({
	markdown,
	isInline = false,
	isCode = false,
}: {
	markdown: string
	isInline?: boolean
	isCode?: boolean
}) {
	return (
		<SharedCopyMarkdownButton
			markdown={markdown}
			copyToClipboard={copyText}
			Control={isCode ? CopyCodeControl : isInline ? InlineCopyMarkdownControl : CopyMarkdownControl}
		/>
	)
}

// Keep the action beside the code's language header.
function CopyCodeControl(props: CopyMarkdownControlProps) {
	return <CopyMarkdownControl {...props} isInline isCode />
}

// the action row keeps both native targets in normal flow
function InlineCopyMarkdownControl(props: CopyMarkdownControlProps) {
	return <CopyMarkdownControl {...props} isInline />
}

// native press and icon rendering surround the shared success state
function CopyMarkdownControl({
	isCopied,
	onCopy,
	isInline,
	isCode,
}: CopyMarkdownControlProps & { isInline?: boolean; isCode?: boolean }) {
	return (
		<Button
			variant={isCode ? "ghost" : "outline"}
			size="icon"
			hasFullTouchTarget
			className={isCode ? undefined : isInline ? "bg-card/90" : "absolute top-2 right-2 bg-card/90"}
			accessibilityLabel={isCopied ? "Copied" : isCode ? "Copy code" : "Copy Markdown for AI"}
			onPress={onCopy}
		>
			<Icon
				as={isCopied ? Check : Copy}
				className={isCopied ? "size-3.5 text-primary" : "size-3.5 text-muted-foreground"}
			/>
		</Button>
	)
}

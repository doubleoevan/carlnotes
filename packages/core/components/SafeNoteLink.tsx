import type { ComponentType, ReactNode } from "react"
import { isAllowedNoteUrl } from "../lib/safeNoteMarkdown"

// the Markdown parser's link props and platform text/link elements
export type SafeNoteLinkProps = {
	children?: ReactNode
	href?: string
	allowedUrls?: ReadonlySet<string>
	onOpenLink?: () => void
}
export type SafeNoteLinkComponents = {
	Link: ComponentType<{ href: string; onPress?: () => void; children?: ReactNode }>
	Text: ComponentType<{ children?: ReactNode }>
}

/**
 * Link to stored Findings and Skill sources. Show other destinations as plain text.
 */
export function SafeNoteLink({
	children,
	href,
	allowedUrls,
	onOpenLink,
	components: { Link, Text },
}: SafeNoteLinkProps & { components: SafeNoteLinkComponents }) {
	if (isAllowedNoteUrl(href, allowedUrls)) {
		return (
			<Link href={href} onPress={onOpenLink}>
				{children}
			</Link>
		)
	}
	// keep a bare destination from appearing twice
	const [firstChild] = Array.isArray(children) ? children : [children]
	const label = typeof firstChild === "string" ? firstChild : null
	return (
		<Text>
			{children}
			{href && href !== label ? ` (${href})` : ""}
		</Text>
	)
}

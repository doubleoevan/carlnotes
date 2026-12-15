import { isSafeHref, NEW_TOPIC_CHAT_HREF, toNewTopicChatLinkedMarkdown } from "@carlnotes/core/lib/safeChatMarkdown"

export { isSafeHref, toNewTopicChatLinkedMarkdown } from "@carlnotes/core/lib/safeChatMarkdown"

import { CODE_BLOCK_LANGUAGES, toCodeBlockLanguage } from "@carlnotes/contracts/codeBlockLanguages"
import { cn } from "@carlnotes/nightshift/classNames"
import type * as React from "react"
import { type CodeHighlighterPlugin, defaultRehypePlugins, Streamdown } from "streamdown"
import { AnchorLink } from "@/components/common/AnchorLink"
import { CODE_BLOCK_COLORS_CLASS } from "@/components/note/noteStyle"
import { toCodeBlockHighlight } from "@/lib/codeHighlighter"
import { openNewTopicChat } from "@/stores/chatPanelStore"

// streamdown's raw plugin is left out, so HTML inside a reply is rendered as characters instead of becoming a live tag
const SAFE_REHYPE_PLUGINS = [defaultRehypePlugins.sanitize, defaultRehypePlugins.harden].filter(
	(plugin) => plugin !== undefined,
)

// Streamdown's code highlighter on highlight.js, which colors a code block in a language a Topic Post's code block
// offers, or one of its extensions, and leaves any other block plain
const STREAMDOWN_PLUGINS: { code: CodeHighlighterPlugin } = {
	code: {
		name: "shiki",
		type: "code-highlighter",
		getSupportedLanguages: () => CODE_BLOCK_LANGUAGES.map((language) => language.value),
		getThemes: () => ["github-light", "github-dark"],
		supportsLanguage: (language) => toCodeBlockLanguage(language) !== null,
		highlight: toCodeBlockHighlight,
	},
}

// a code block's body alone, with no language header and no frame around the body
const BARE_CODE_BLOCK_CLASS = [
	// Keep a Fix Prompt in its keyboard-accessible outer scroll region.
	"[&_[data-streamdown=code-block-body]]:max-h-none! [&_[data-streamdown=code-block-body]]:overflow-visible!",
	"[&_[data-streamdown=code-block-body]_pre]:whitespace-pre-wrap [&_[data-streamdown=code-block-body]_pre]:wrap-anywhere",
	"[&_[data-streamdown=code-block-header]]:hidden",
	"[&_[data-streamdown=code-block]]:my-2 [&_[data-streamdown=code-block]]:gap-0 [&_[data-streamdown=code-block]]:p-0",
	"[&_[data-streamdown=code-block]]:border-0 [&_[data-streamdown=code-block]]:bg-transparent",
].join(" ")

// the controls of a bare code block, which has no copy or download button
const BARE_CODE_BLOCK_CONTROLS = { code: false }

/**
 * Renders model-written Markdown, completing half-open blocks so a fence never flashes as backticks, with its code
 * blocks in the Topic Posts' code colors. A bare code block shows its body alone, with no language header, buttons, or
 * frame
 */
export function ChatMarkdown({
	markdown,
	isCodeBlockBare = false,
	className,
}: {
	markdown: string
	isCodeBlockBare?: boolean
	className?: string
}) {
	return (
		<Streamdown
			className={cn(
				className ?? "space-y-1.5 text-sm leading-relaxed",
				CODE_BLOCK_COLORS_CLASS,
				isCodeBlockBare && BARE_CODE_BLOCK_CLASS,
			)}
			components={MARKDOWN_COMPONENTS}
			rehypePlugins={SAFE_REHYPE_PLUGINS}
			plugins={STREAMDOWN_PLUGINS}
			controls={isCodeBlockBare ? BARE_CODE_BLOCK_CONTROLS : undefined}
		>
			{toNewTopicChatLinkedMarkdown(markdown)}
		</Streamdown>
	)
}

// a web-scheme link renders through the shared link component
function ReplyLink({ href, children }: { href?: string; children?: React.ReactNode }) {
	// open the new-topic chat from the words that name it
	if (href === NEW_TOPIC_CHAT_HREF) {
		return (
			<button type="button" onClick={() => openNewTopicChat()} className="sentence-link">
				{children}
			</button>
		)
	}
	if (!isSafeHref(href)) {
		return <span>{children}</span>
	}
	return (
		<AnchorLink href={href} className="sentence-link">
			{children}
		</AnchorLink>
	)
}

// an image renders as a link to itself
function ReplyImage({ src, alt }: { src?: string; alt?: string }) {
	if (!isSafeHref(src)) {
		return <span>{alt ?? ""}</span>
	}
	return (
		<AnchorLink href={src} className="sentence-link">
			{alt || "image"}
		</AnchorLink>
	)
}

// only the security-bearing elements are overridden. formatting keeps Streamdown's own styling
const MARKDOWN_COMPONENTS = {
	// GFM task markers are read-only. Expose their state beside the following task text.
	input: ({ checked: isTaskChecked }: { checked?: boolean }) => (
		<input
			type="checkbox"
			checked={isTaskChecked ?? false}
			disabled
			aria-label={isTaskChecked ? "Completed task" : "Incomplete task"}
		/>
	),
	a: ReplyLink,
	img: ReplyImage,
} as const

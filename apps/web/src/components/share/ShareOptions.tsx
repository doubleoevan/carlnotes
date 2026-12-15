import { visitAction } from "@carlnotes/core/lib/visitActions"
import { cn } from "@carlnotes/nightshift/classNames"
import { Check, Mail, MessageSquare } from "lucide-react"
import type * as React from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { BrandIcon } from "@/components/common/BrandIcon"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"

// one size for every icon in the share menu, so the labels line up
export const SHARE_OPTION_ICON_CLASS = "size-4 shrink-0"

// the row shape every share menu option keeps, live or disabled, so the labels line up
const SHARE_OPTION_LAYOUT_CLASS = "flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-sm"

// every option in the share menu, whichever kind it is
export const SHARE_OPTION_CLASS = `hover:bg-accent focus-visible:bg-accent ${SHARE_OPTION_LAYOUT_CLASS} focus-visible:outline-none`

// the invite option's label, which doubles as the key its copied confirmation is held under
export const INVITE_LABEL = "Copy invite link"

// the same option where a share sheet opens instead, so the label promises what the tap does
export const INVITE_SHARE_LABEL = "Share invite link"

// the label for copying a page's own url, distinct from the invite link that grants access
export const COPY_PAGE_LABEL = "Copy page link"

// the platforms a page gets posted to
export const POST_PLATFORM_TARGETS = [
	{
		// the label is "x.com" instead of the single letter, which no icon distinguishes
		label: "x.com",
		icon: <BrandIcon brand="x" className={SHARE_OPTION_ICON_CLASS} />,
		toUrl: (url: string, title: string) => `https://x.com/intent/post?url=${url}&text=${title}`,
	},
	{
		label: "Bluesky",
		icon: <BrandIcon brand="bluesky" className={SHARE_OPTION_ICON_CLASS} />,
		toUrl: (url: string, title: string) => `https://bsky.app/intent/compose?text=${title}%20${url}`,
	},
	{
		label: "LinkedIn",
		icon: <BrandIcon brand="linkedin" className={SHARE_OPTION_ICON_CLASS} />,
		toUrl: (url: string) => `https://www.linkedin.com/sharing/share-offsite/?url=${url}`,
	},
	{
		label: "Reddit",
		icon: <BrandIcon brand="reddit" className={SHARE_OPTION_ICON_CLASS} />,
		toUrl: (url: string, title: string) => `https://reddit.com/submit?url=${url}&title=${title}`,
	},
]

// the two options that send an invite link to one person instead of posting it
const EMAIL_TARGET = {
	label: "Email",
	icon: <Mail className={SHARE_OPTION_ICON_CLASS} />,
	toUrl: (url: string, title: string) => `mailto:?subject=${title}&body=${url}`,
}
const TEXT_TARGET = {
	label: "Text",
	icon: <MessageSquare className={SHARE_OPTION_ICON_CLASS} />,
	// "?&body=" instead of either separator alone, the one spelling both ios and android open
	toUrl: (url: string, title: string) => `sms:?&body=${title}%20${url}`,
}
export const SEND_TARGETS = [TEXT_TARGET, EMAIL_TARGET]

/**
 * A share menu option per platform, live where the page url works and disabled with a call-to-action otherwise.
 */
export function ShareTargetOptions({
	shareTargets,
	isEnabled,
	encodedUrl,
	encodedTitle,
	reason,
	onDisabledOptionClick,
	onPlatformOptionClick,
}: {
	shareTargets: { label: string; icon: React.ReactNode; toUrl: (url: string, title: string) => string }[]
	isEnabled: boolean
	encodedUrl: string
	encodedTitle: string
	reason: string
	onDisabledOptionClick?: () => void
	// called with the platform's lowercased label as the share channel if its option is clicked
	onPlatformOptionClick?: (channel: string) => void
}) {
	return (
		<>
			{shareTargets.map((shareTarget) =>
				isEnabled ? (
					<AnchorLink
						key={shareTarget.label}
						href={shareTarget.toUrl(encodedUrl, encodedTitle)}
						onClick={() => {
							visitAction("visit_share_row_selected", { row: shareTarget.label.toLowerCase().replace(".", "_") })
							onPlatformOptionClick?.(shareTarget.label.toLowerCase())
						}}
						className={SHARE_OPTION_CLASS}
					>
						{shareTarget.icon}
						{shareTarget.label}
					</AnchorLink>
				) : (
					<DisabledShareOption
						key={shareTarget.label}
						label={shareTarget.label}
						icon={shareTarget.icon}
						disabledReason={reason}
						onClick={onDisabledOptionClick}
					/>
				),
			)}
		</>
	)
}

// a share option that is disabled for a subject that is not public
export function DisabledShareOption({
	label,
	icon,
	disabledReason,
	onClick,
}: {
	label: string
	icon?: React.ReactNode
	disabledReason: string
	// only passed in as a call-to-action for the owner
	onClick?: () => void
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<button
					type="button"
					aria-disabled={onClick ? undefined : "true"}
					onClick={onClick}
					className={cn(
						SHARE_OPTION_LAYOUT_CLASS,
						// the owner's live option reads at full muted strength, and only a disabled one dims
						onClick
							? "text-muted-foreground hover:bg-accent cursor-pointer"
							: "text-muted-foreground/60 cursor-not-allowed",
					)}
				>
					{icon}
					{label}
				</button>
			</TooltipTrigger>
			<TooltipContent>{disabledReason}</TooltipContent>
		</Tooltip>
	)
}

// the clipboard option, which shows a confirmation in place
export function CopyLinkOption({
	label: copyLinkLabel,
	icon,
	className,
	isCopied,
	onCopy,
}: {
	label: string
	icon?: React.ReactNode
	className?: string
	isCopied: boolean
	onCopy: () => void
}) {
	return (
		<button
			type="button"
			onClick={() => {
				visitAction("visit_share_row_selected", { row: copyLinkLabel === "Copy RSS" ? "rss" : "copy-link" })
				onCopy()
			}}
			className={cn(className, isCopied && "text-link")}
		>
			{icon}
			{isCopied ? "Copied" : copyLinkLabel}
			{isCopied && <Check className="ml-auto size-4" />}
		</button>
	)
}

import { toCountLabel } from "@carlnotes/contracts/text"
import { type KeyboardEvent, type ReactElement, useRef, useState } from "react"
import { UserAvatar } from "@/components/branding/UserAvatar"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { isWideScreen } from "@/lib/utils"
import type { ChatRoomOption } from "./ChatOptionsMenu"

type ChatRoomTooltipProps = {
	chatRoom?: ChatRoomOption
	isPanelEnlarged?: boolean
	disabled?: boolean
	children: ReactElement
}

/** Shows the chat room's page link, team, and members beside its button. */
export function ChatRoomTooltip({ chatRoom, isPanelEnlarged, disabled, children }: ChatRoomTooltipProps) {
	// keep the chat room button and the page link reachable from each other
	const [isOpen, setIsOpen] = useState(false)
	const buttonRef = useRef<HTMLButtonElement>(null)
	const linkRef = useRef<HTMLAnchorElement>(null)

	// private chats and the placeholder have no chat room details
	if (!chatRoom) {
		return children
	}

	// move keyboard focus from the chat room button to its tooltip link on Left Arrow
	function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
		if (
			!isOpen ||
			disabled ||
			event.key !== "ArrowLeft" ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		) {
			return
		}
		event.preventDefault()
		linkRef.current?.focus()
	}

	return (
		<Tooltip open={isOpen && !disabled} onOpenChange={(open) => setIsOpen(open && !disabled)}>
			<TooltipTrigger
				asChild
				ref={buttonRef}
				aria-keyshortcuts="ArrowLeft"
				onKeyDown={handleKeyDown}
				onBlur={(event) => {
					// keep the tooltip open while focus moves to the title link
					if (linkRef.current && event.relatedTarget === linkRef.current) {
						event.preventDefault()
					}
				}}
			>
				{children}
			</TooltipTrigger>
			<TooltipContent
				side={isPanelEnlarged || (isOpen && !isWideScreen()) ? "bottom" : "left"}
				align={isPanelEnlarged ? "start" : "center"}
				sideOffset={8}
				hideWhenDetached
				aria-label={`${chatRoom.name} chat details`}
				className="max-w-[min(16rem,var(--radix-tooltip-content-available-width))]"
				onEscapeKeyDown={(event) => {
					// Escape dismisses the tooltip before the surrounding panel handles its own shortcut
					event.stopPropagation()
					if (linkRef.current?.matches(":focus")) {
						buttonRef.current?.focus()
					}
				}}
			>
				<div className="max-h-[calc(var(--radix-tooltip-content-available-height)-0.75rem)] overflow-y-auto">
					<AnchorLink
						href={chatRoom.pageHref}
						ref={linkRef}
						onBlur={() => setIsOpen(false)}
						className="rounded-sm font-semibold underline focus-visible:outline-2 focus-visible:-outline-offset-2"
					>
						{chatRoom.name}
					</AnchorLink>
					{chatRoom.team.name !== chatRoom.name && (
						<p className="text-primary-foreground/80 text-xs">{chatRoom.team.name}</p>
					)}
					<ChatRoomTooltipMembers chatRoom={chatRoom} />
				</div>
			</TooltipContent>
		</Tooltip>
	)
}

// the tooltip mounts this list on open, including for a chat room with many members
function ChatRoomTooltipMembers({ chatRoom }: { chatRoom: ChatRoomOption }) {
	const { chatRoomMembers, additionalMemberCount = 0, hiddenMemberCount = 0 } = chatRoom
	return (
		<>
			{chatRoomMembers && chatRoomMembers.length > 0 && (
				<ul className="mt-1.5 space-y-1">
					{chatRoomMembers.map((member) => (
						<li key={member.userId} className="flex items-center gap-1.5">
							<UserAvatar {...member} className="size-4" />
							{member.username}
						</li>
					))}
				</ul>
			)}
			{additionalMemberCount > 0 && <p className="mt-1.5">{toCountLabel(additionalMemberCount, "more member")}</p>}
			{hiddenMemberCount > 0 && <p className="mt-1.5">{toCountLabel(hiddenMemberCount, "hidden member")}</p>}
		</>
	)
}

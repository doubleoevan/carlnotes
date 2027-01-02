// the chat panel widget: the pill it collapses to, the docked frame, and the title bar

import { CHAT_NAME, type ChatMention } from "@carlnotes/contracts/chat"
import { type ChatPillElements, ChatPill as SharedChatPill } from "@carlnotes/core/components/ChatPill"
import { useChatMentionCount } from "@carlnotes/core/stores/chatRoomStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { ICON_ACTION_CLASS } from "@carlnotes/nightshift/iconAction"
import { Maximize2, Minimize2, Minus } from "lucide-react"
import type * as React from "react"
import { createPortal } from "react-dom"
import { CoffeeCup } from "@/components/branding/CoffeeCup"
import { CoffeeMug } from "@/components/branding/CoffeeMug"
import { CoffeeMugs } from "@/components/branding/CoffeeMugs"
import { CoffeePot } from "@/components/branding/CoffeePot"
import { UpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/primitives/tooltip"
import { useIsMounted } from "@/hooks/useBrowserValue"
import { useKeyboardViewport } from "@/hooks/useKeyboardViewport"
import type { ChatPanelState } from "@/stores/chatPanelStore"
import { useIsPodcastPlayerShown } from "@/stores/podcastEpisodePlayerStore"
import {
	ChatOptionsMenu,
	type ChatOptionsMenuProps,
	type CurrentChatRoomOption,
	hasChatOptions,
} from "./ChatOptionsMenu"
import { DisabledRoomComposer } from "./ChatRoomComposer"

// the loading chat message that the chat panel shows while the chat history is loading
export function ChatMessagesLoading() {
	return (
		<div className="text-muted-foreground font-display flex min-h-0 flex-1 items-center justify-center gap-2 text-sm">
			<CoffeePot className="size-12" />
			Pouring…
		</div>
	)
}

/**
 * The panel before the conversation chat messages load.
 */
export function ChatLoadingPanel({
	isEnlarged,
	onPanelState,
}: {
	isEnlarged: boolean
	onPanelState: (nextPanelState: ChatPanelState) => void
}) {
	return (
		<ChatPanelWidget isEnlarged={isEnlarged} onPanelState={onPanelState}>
			<ChatMessagesLoading />
			<DisabledRoomComposer />
		</ChatPanelWidget>
	)
}

// the docked chat panel's placement and width. it fills the full viewport height
const DOCKED_CHAT_PANEL_CLASS = "top-3 bottom-safe right-3 left-3 sm:left-auto sm:w-[26rem] md:w-[30rem]"

// the chat panel's elevated drop shadow
const CHAT_PANEL_ELEVATION_CLASS =
	"shadow-[0_12px_28px_rgba(0,0,0,0.35),0_32px_80px_-12px_rgba(0,0,0,0.6),0_0_48px_rgba(0,0,0,0.55)] ring-1 ring-black/10 dark:ring-white/20"

/**
 * Renders a chat panel with its title bar on the body, over a dimming overlay while enlarged.
 */
export function ChatPanelWidget({
	isEnlarged,
	onPanelState,
	isChatRoom,
	currentChatRoom,
	chatRoomMenu,
	children,
}: {
	isEnlarged: boolean
	onPanelState: (nextPanelState: ChatPanelState) => void
	// a chat room shows the pair of mugs while a private chat only shows one mug
	isChatRoom?: boolean
	// the chat room that the chat rooms menu highlights as open
	currentChatRoom?: CurrentChatRoomOption
	// the chat rooms menu only shows if the menu has options
	chatRoomMenu?: ChatOptionsMenuProps
	children: React.ReactNode
}) {
	// a phone keyboard leaves the enlarged panel sized to what stays visible, down to the keyboard's edge,
	// so its buttons stay where they are rendered and nothing shows through beneath it
	const keyboardViewport = useKeyboardViewport()
	const keyboardPanelStyle =
		isEnlarged && keyboardViewport
			? { top: keyboardViewport.top + 12, height: keyboardViewport.height - 12, bottom: "auto" }
			: undefined
	return (
		<BodyPortal>
			{/* only show an overlay on the page if the chat panel is enlarged */}
			{isEnlarged && <div className="fixed inset-0 z-40 bg-black/50" aria-hidden="true" />}

			{/* Escape also minimizes the chat panel */}
			<section
				aria-label={CHAT_NAME}
				onKeyDown={(event) => event.key === "Escape" && onPanelState("collapsed")}
				className={cn(
					"bg-popover @container fixed z-50 flex flex-col overflow-hidden rounded-xl",
					CHAT_PANEL_ELEVATION_CLASS,
					isEnlarged ? "bottom-safe top-3 right-3 left-3 sm:inset-6" : DOCKED_CHAT_PANEL_CLASS,
				)}
				style={keyboardPanelStyle}
			>
				<ChatPanelHeader
					isEnlarged={isEnlarged}
					onPanelState={onPanelState}
					isChatRoom={isChatRoom}
					currentChatRoom={currentChatRoom}
					chatRoomMenu={chatRoomMenu}
				/>
				{children}
			</section>
		</BodyPortal>
	)
}

/**
 * Renders the shared chat launcher in the browser portal.
 */
export function ChatPill({
	onOpenChat,
	chatMentions,
	onIntent,
}: {
	onIntent?: () => void
	onOpenChat: () => void
	chatMentions: ChatMention[]
}) {
	const chatMentionCount = useChatMentionCount(chatMentions)
	return (
		<BodyPortal>
			<SharedChatPill
				onIntent={onIntent}
				onOpenChat={onOpenChat}
				chatMentions={chatMentions}
				chatMentionCount={chatMentionCount}
				elements={CHAT_PILL_ELEMENTS}
				badge={
					<UpdateCountBadge
						chatMentions={chatMentions}
						chatMentionCount={chatMentionCount}
						className="absolute -top-1.5 -right-1"
						countBadgeClassName="bg-card text-card-foreground h-5 min-w-5 border text-xs"
					/>
				}
			/>
		</BodyPortal>
	)
}

// keep the browser's portal position, player clearance, and hover effects in its button adapter
const CHAT_PILL_ELEMENTS: ChatPillElements = {
	Button: function ChatPillButton({ children, onOpenChat, onIntent, label }) {
		const isPodcastPlayerShown = useIsPodcastPlayerShown()
		return (
			<button
				type="button"
				aria-label={label}
				onClick={onOpenChat}
				onMouseEnter={onIntent}
				onFocus={onIntent}
				onTouchStart={onIntent}
				className={cn(
					"bg-primary text-primary-foreground font-display fixed right-3 z-50 flex items-center gap-2 rounded-full py-2.5 pr-4 pl-3 text-sm transition-transform hover:scale-105",
					isPodcastPlayerShown ? "bottom-[calc(6rem+env(safe-area-inset-bottom))]" : "bottom-safe",
					CHAT_PANEL_ELEVATION_CLASS,
				)}
			>
				{children}
			</button>
		)
	},
	Label: ({ children }) => <>{children}</>,
	CoffeeCup: () => <CoffeeCup className="size-5.5" />,
}

// the chat panel title display with coffee cups
function ChatPanelTitle({ isChatRoom }: { isChatRoom?: boolean }) {
	return (
		<span className="flex flex-1 items-center gap-2">
			{isChatRoom ? (
				<CoffeeMugs className="h-4 w-auto shrink-0 -translate-y-1" />
			) : (
				<CoffeeMug className="size-5 shrink-0" />
			)}
			<h2 className="font-display text-lg leading-none">{CHAT_NAME}</h2>
		</span>
	)
}

// the chat panel title bar: the static title and its buttons, with the chat room switcher as its own row below
function ChatPanelHeader({
	isEnlarged,
	onPanelState,
	isChatRoom,
	currentChatRoom,
	chatRoomMenu,
}: Omit<React.ComponentProps<typeof ChatPanelWidget>, "children">) {
	return (
		<header className="flex shrink-0 flex-col border-b">
			<div className="flex items-center gap-2 px-3 py-2.5">
				<ChatPanelTitle isChatRoom={isChatRoom} />
				{/* the buttons are grouped to the right */}
				<div className="flex items-center">
					{/* the size toggle reads as an "expand" and "collapse" pair. a phone is always full screen.
					    the toggle only shows up on a wide screen */}
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								aria-label={isEnlarged ? "Collapse" : "Expand"}
								onClick={() => onPanelState(isEnlarged ? "open" : "enlarged")}
								className={cn(
									"text-muted-foreground hover:text-foreground hidden h-8 place-items-center rounded-md sm:grid",
									ICON_ACTION_CLASS,
								)}
							>
								{isEnlarged ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
							</button>
						</TooltipTrigger>
						<TooltipContent>{isEnlarged ? "Collapse" : "Expand"}</TooltipContent>
					</Tooltip>
					{/* the "minimize" dash closes the panel to its pill */}
					<Tooltip>
						<TooltipTrigger asChild>
							<button
								type="button"
								aria-label="Minimize"
								onClick={() => onPanelState("collapsed")}
								className={cn(
									"text-muted-foreground hover:text-foreground grid h-8 place-items-center rounded-md",
									ICON_ACTION_CLASS,
								)}
							>
								<Minus className="size-4" />
							</button>
						</TooltipTrigger>
						<TooltipContent>Minimize</TooltipContent>
					</Tooltip>
				</div>
			</div>
			{/* the chat room switcher row names what is open and lists the other chat rooms to switch to */}
			{chatRoomMenu && hasChatOptions(chatRoomMenu) && (
				<div className="border-t">
					<ChatOptionsMenu {...chatRoomMenu} currentChatRoom={currentChatRoom} isEnlarged={isEnlarged} />
				</div>
			)}
		</header>
	)
}

// the children in a portal on the body, above the page, rendered once BodyPortal has mounted in the browser
function BodyPortal({ children }: { children: React.ReactNode }): React.ReactPortal | null {
	return useIsMounted() ? createPortal(children, document.body) : null
}

import { toChatMentionCount } from "@carlnotes/contracts/chat"
import { cn } from "@carlnotes/nightshift/classNames"
import { Check, Users } from "lucide-react"
import { TeamAvatar } from "@/components/branding/TeamAvatar"
import { CountBadge } from "@/components/common/CountBadge"
import { MENU_OPTION_CLASS, MENU_OPTION_SELECTED_CLASS } from "@/lib/styleClasses"
import type { ChatRoomOption } from "./ChatOptionsMenu"
import { ChatRoomTooltip } from "./ChatRoomTooltip"

type ChatRoomMenuRowProps = { chatRoom: ChatRoomOption; onSelect: () => void }

/**
 * Selects a chat room or opens its page from the tooltip beside the row.
 */
export function ChatRoomMenuRow({ chatRoom, onSelect }: ChatRoomMenuRowProps) {
	return (
		<ChatRoomTooltip chatRoom={chatRoom}>
			<button
				type="button"
				onClick={onSelect}
				className={cn(MENU_OPTION_CLASS, chatRoom.isActive && MENU_OPTION_SELECTED_CLASS)}
			>
				<TeamAvatar team={chatRoom.team} className="size-5 shrink-0" />
				<span className={cn("min-w-0 flex-1 truncate", chatRoom.isHighlighted && "text-link font-medium")}>
					{chatRoom.name}
				</span>
				{chatRoom.isTeamChatRoom && <Users className="text-muted-foreground size-3.5 shrink-0" />}
				{chatRoom.chatMentions && chatRoom.chatMentions.length > 0 && (
					<CountBadge count={toChatMentionCount(chatRoom.chatMentions)} className="h-5 min-w-5 shrink-0 text-xs" />
				)}
				{chatRoom.isActive && <Check className="text-primary size-4 shrink-0" />}
			</button>
		</ChatRoomTooltip>
	)
}

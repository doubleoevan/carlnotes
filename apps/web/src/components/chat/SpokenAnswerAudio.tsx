import { authClient } from "@carlnotes/client/authClient"
import { PLANS_PATH, PURCHASE_COPY } from "@carlnotes/contracts/plans"
import { CHAT_REJECTION_COPY } from "@carlnotes/core/lib/chatRejectionCopy"
import { clearSpokenAnswers } from "@carlnotes/core/stores/spokenAnswerStore"
import { registerVoiceNotices } from "@carlnotes/core/stores/voiceNoticeStore"
import { useEffect, useRef } from "react"
import { toast } from "sonner"
import { registerSpokenAnswerAudio } from "@/stores/spokenAnswerStore"

/**
 * The audio element that the hosts' spoken answers play through, and the toasts that show the voice notices.
 */
export function SpokenAnswerAudio() {
	// another tab may end the session while this page still holds a paused private reply
	const { data: session } = authClient().useSession()
	const userId = session?.user.id
	const audioRef = useRef<HTMLAudioElement>(null)
	// biome-ignore lint/correctness/useExhaustiveDependencies: changing accounts must discard the previous audio and player
	useEffect(() => {
		if (!audioRef.current) {
			return
		}
		const unregisterSpokenAnswerAudio = registerSpokenAnswerAudio(audioRef.current)
		return () => {
			clearSpokenAnswers()
			unregisterSpokenAnswerAudio()
		}
	}, [userId])

	// register the voice notices as toasts, and the spent budget's toast with the plans link
	useEffect(
		() =>
			registerVoiceNotices({
				showNotice: (message, action) =>
					action ? toast(message, { action: { label: action.label, onClick: action.onPress } }) : toast(message),
				showSpentBudgetNotice: toastSpentBudget,
			}),
		[],
	)
	return (
		// biome-ignore lint/a11y/useMediaCaption: carl's spoken answer is the reply text already on screen
		<audio ref={audioRef} preload="auto" />
	)
}

// toast the spent budget's upgrade line, with the action that opens the plans page
function toastSpentBudget(): void {
	toast(CHAT_REJECTION_COPY.budget, {
		action: { label: PURCHASE_COPY.pickUpMoreCoffee, onClick: () => window.location.assign(PLANS_PATH) },
	})
}

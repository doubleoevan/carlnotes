// spokenQuestionsPaused tests: what a mic does past the spoken questions cutoff on each plan and platform
import { expect, test } from "bun:test"
import { toSpokenQuestionsPausedAction } from "./spokenQuestionsPaused"

// Enterprise has no plan above it anywhere, and the app's store sells nothing above premium, so each mic toasts
test("an Enterprise mic, and a premium mic in the app, toast past the spoken questions cutoff", () => {
	expect(
		toSpokenQuestionsPausedAction({ plan: "enterprise", upgradePromptCta: "chat-voice", platform: "web" }),
	).toEqual({ kind: "toast", prompt: "Speak with Carl again on the 1st." })
	expect(
		toSpokenQuestionsPausedAction({ plan: "enterprise", upgradePromptCta: "podcast-question", platform: "mobile" }),
	).toEqual({ kind: "toast", prompt: "Speak with Carl and Vienna again on the 1st." })
	expect(
		toSpokenQuestionsPausedAction({ plan: "premium", upgradePromptCta: "chat-voice", platform: "mobile" }),
	).toEqual({ kind: "toast", prompt: "Speak with Carl again on the 1st." })
})

// the web sells Enterprise above premium, so a premium mic on the web opens the plans page
test("a premium mic on the web opens the plans page", () => {
	expect(toSpokenQuestionsPausedAction({ plan: "premium", upgradePromptCta: "chat-voice", platform: "web" })).toEqual({
		kind: "navigate",
		navigation: { to: "/plans", search: { cta: "chat-voice" } },
	})
})

// free, plus, and a session with no plan yet open the plans page with the mic's call to action
test("a free or plus mic past the spoken questions cutoff opens the plans page", () => {
	expect(toSpokenQuestionsPausedAction({ plan: "free", upgradePromptCta: "chat-voice", platform: "web" })).toEqual({
		kind: "navigate",
		navigation: { to: "/plans", search: { cta: "chat-voice" } },
	})
	expect(
		toSpokenQuestionsPausedAction({ plan: "plus", upgradePromptCta: "podcast-question", platform: "mobile" }),
	).toEqual({ kind: "navigate", navigation: { to: "/plans", search: { cta: "podcast-question" } } })
	expect(toSpokenQuestionsPausedAction({ plan: undefined, upgradePromptCta: "chat-voice", platform: "web" })).toEqual({
		kind: "navigate",
		navigation: { to: "/plans", search: { cta: "chat-voice" } },
	})
})

// a user who cannot buy a plan where the mic is, like a Stripe subscriber in the app, toasts on every plan
test("a mic past the spoken questions cutoff toasts if the user cannot buy a plan there", () => {
	expect(
		toSpokenQuestionsPausedAction({
			plan: "free",
			upgradePromptCta: "chat-voice",
			platform: "mobile",
			canPurchase: false,
		}),
	).toEqual({ kind: "toast", prompt: "Speak with Carl again on the 1st." })
	expect(
		toSpokenQuestionsPausedAction({
			plan: "plus",
			upgradePromptCta: "podcast-question",
			platform: "mobile",
			canPurchase: false,
		}),
	).toEqual({ kind: "toast", prompt: "Speak with Carl and Vienna again on the 1st." })
})

import { authClient, passSignupGate } from "@carlnotes/client/authClient"
import { SIGNUP_CTA_COOKIE_NAME, toCtaTag } from "@carlnotes/contracts/signupCta"
import { MIN_PASSWORD_LENGTH } from "@carlnotes/contracts/signupGate"
import { SITE_URL } from "@carlnotes/contracts/site"
import { SIGNUP_PROMPTS } from "@carlnotes/core/lib/signupPrompts"
import { visitAction } from "@carlnotes/core/lib/visitActions"
import { useEffect, useState } from "react"
import { SessionLayout } from "@/components/session/SessionLayout"
import { TurnstileWidget } from "@/components/session/TurnstileWidget"
import { VerifyEmailNotice } from "@/components/session/VerifyEmailNotice"
import { useCtaPromptToast } from "@/hooks/useCtaPromptToast"
import { usePageTitle } from "@/hooks/usePageTitle"
import { useSearchParams } from "@/hooks/useSearchParams"
import { isPathAtOrAfter, toSafeRedirectPath } from "@/lib/utils"

// the one toast that names the action a visitor tried
const SIGNUP_PROMPT_TOAST_ID = "signup-prompt"

/**
 * Renders the signup page, with one-click OAuth and a password form on request behind a Turnstile check.
 */
export function SignupPage() {
	usePageTitle("Sign up")
	// the path a signup returns to, from the next param
	const searchParams = useSearchParams()
	const redirectPath = toSafeRedirectPath(searchParams.get("next"))
	// the cta param for analytics, which names the button that brought this visitor here
	const ctaParam = searchParams.get("cta")
	const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [isSubmitting, setIsSubmitting] = useState(false)
	const [spentTokenCount, setSpentTokenCount] = useState(0)
	// the address a succeeded password signup was sent to, which swaps the form for a non-blocking notice
	const [verifyingEmail, setVerifyingEmail] = useState<string | null>(null)

	// remember which button brought this visitor here, so signup_completed can track what converted
	useEffect(() => {
		const ctaTag = toCtaTag(ctaParam)
		if (ctaTag) {
			// biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API it prefers is missing in Safari
			document.cookie = `${SIGNUP_CTA_COOKIE_NAME}=${ctaTag}; max-age=1800; path=/`
		}
	}, [ctaParam])

	// say what signing up unlocks if an action the visitor tried brought them here
	useCtaPromptToast(SIGNUP_PROMPTS, SIGNUP_PROMPT_TOAST_ID)

	// validates the turnstile token, then creates the account with a password
	const handlePasswordSignup = async (email: string, password: string): Promise<void> => {
		if (!turnstileToken) {
			setError("Complete the challenge above first.")
			return
		}
		setIsSubmitting(true)
		setError(null)

		// checking the token spends it, so the token count must be incremented to issue a new one
		const failAndRenewChallenge = (message: string): void => {
			setError(message)
			setTurnstileToken(null)
			setSpentTokenCount((previousTokenCount) => previousTokenCount + 1)
			setIsSubmitting(false)
		}

		// a dropped network call reads as a failed check instead of a Submit button that stays stuck
		try {
			// the gate proves a human asked for this, and only then does the account get created
			const gate = await passSignupGate(turnstileToken)
			if ("error" in gate) {
				failAndRenewChallenge(gate.error)
				return
			}
			const name = email.split("@")[0] ?? email
			visitAction("visit_sign_up_method_selected", { method: "email" })
			const { error: signUpError } = await authClient().signUp.email({
				email,
				password,
				name,
				callbackURL: toVerificationLinkPath(redirectPath),
			})
			if (signUpError) {
				visitAction("visit_auth_action", { action: "failed", method: "email" })
				failAndRenewChallenge(signUpError.message ?? "Sign up failed.")
				return
			}
			setVerifyingEmail(email)
		} catch {
			visitAction("visit_auth_action", { action: "failed", method: "email" })
			failAndRenewChallenge("Carl didn't catch that. Please try again.")
		}
	}

	// a password signup succeeded. show the non-blocking verification notice instead of the form
	if (verifyingEmail) {
		return <VerifyEmailNotice email={verifyingEmail} redirectPath={redirectPath} />
	}

	return (
		<SessionLayout
			submitLabel="Sign up"
			onSubmit={handlePasswordSignup}
			redirectPath={redirectPath}
			error={error}
			isSubmitting={isSubmitting}
			extraFields={<TurnstileWidget onVerify={setTurnstileToken} spentTokenCount={spentTokenCount} />}
			passwordMinLength={MIN_PASSWORD_LENGTH}
			footerPrompt={"Already have an account? "}
			footerLinkLabel="Log in"
			footerHref={`/login?next=${encodeURIComponent(redirectPath)}`}
		/>
	)
}

// returns the page that the link in the verification email opens, which is the home page if the redirect path is an
// app's sign-in request or its consent page. a link in an email must not repeat such a request
function toVerificationLinkPath(redirectPath: string): string {
	// a browser removes the dots from a path such as /topics/../api
	const { pathname } = new URL(redirectPath, SITE_URL)
	const isSignInRequest = ["/api", "/mcp"].some((parentPath) => isPathAtOrAfter(pathname, parentPath))
	return isSignInRequest ? "/" : redirectPath
}

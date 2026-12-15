import { authClient } from "@carlnotes/client/authClient"
import { REQUEST_FAILED_TEXT } from "@carlnotes/core/lib/sessionCopy"
import { visitAction } from "@carlnotes/core/lib/visitActions"
import { useState } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { SessionLayout } from "@/components/session/SessionLayout"
import { toSignupHref } from "@/components/session/signupPrompts"
import { usePageTitle } from "@/hooks/usePageTitle"
import { useSearchParams } from "@/hooks/useSearchParams"
import { toAuthorizeReturnPath, toSafeRedirectPath } from "@/lib/utils"

/**
 * The login page. oauth is one click, and email is a step, revealed on request
 */
export function LoginPage() {
	usePageTitle("Log in")
	const [error, setError] = useState<string | null>(null)
	const [isSubmitting, setIsSubmitting] = useState(false)
	// the path sign-in returns to, an mcp client's authorize request or else the next param
	const searchParams = useSearchParams()
	const redirectPath = toSafeRedirectPath(toAuthorizeReturnPath(searchParams) ?? searchParams.get("next"))

	// logs in with the existing account's email and password
	const handleLogin = async (email: string, password: string): Promise<void> => {
		setIsSubmitting(true)
		setError(null)
		visitAction("visit_sign_in_method_selected", { method: "email" })
		try {
			const { error: signInError } = await authClient().signIn.email({ email, password })
			if (!signInError) {
				// reload the session cache on the destination page
				window.location.href = redirectPath
				return
			}
			setError(signInError.message ?? "Log in failed.")
		} catch {
			setError(REQUEST_FAILED_TEXT)
		}

		// allow another attempt after a rejection or a dropped request
		visitAction("visit_auth_action", { action: "failed", method: "email" })
		setIsSubmitting(false)
	}

	return (
		<SessionLayout
			submitLabel="Log in"
			onSubmit={handleLogin}
			redirectPath={redirectPath}
			error={error}
			isSubmitting={isSubmitting}
			// the reset password link at the bottom of the login form
			extraFields={
				<AnchorLink
					href="/reset-password"
					className="text-muted-foreground hover:text-foreground block text-right text-sm underline underline-offset-4"
				>
					Forgot password?
				</AnchorLink>
			}
			footerPrompt={"Don't have an account? "}
			footerLinkLabel="Sign up"
			footerHref={toSignupHref("login", redirectPath)}
		/>
	)
}

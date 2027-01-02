// tests for the page that a sign-up comes back to. the link in the verification email and the link to the login page
// both keep the path of that page
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as authClientModule from "@carlnotes/client/authClient"
import { act } from "react"
import * as sessionLayout from "@/components/session/SessionLayout"
import * as ctaPromptToast from "@/hooks/useCtaPromptToast"
import * as searchParamsHook from "@/hooks/useSearchParams"
import { type HookTestHarness, renderTestHook } from "@/lib/hookTestHarness"
import { SignupPage } from "./SignupPage"

let harness: HookTestHarness<null> | undefined
afterEach(async () => {
	await harness?.close()
	harness = undefined
	mock.restore()
})

// signs a user up on the signup page with a next parameter, and returns where the login link and the email's link lead
async function signUpWithNextPath(nextPath: string | null): Promise<{ loginHref: string; emailLinkPath: unknown }> {
	type SessionLayoutProps = Parameters<typeof sessionLayout.SessionLayout>[0]
	let sessionLayoutProps = {} as SessionLayoutProps
	spyOn(sessionLayout, "SessionLayout").mockImplementation((props) => {
		sessionLayoutProps = props
		return null as never
	})
	spyOn(ctaPromptToast, "useCtaPromptToast").mockReturnValue(undefined)
	spyOn(searchParamsHook, "useSearchParams").mockReturnValue(new URLSearchParams(nextPath ? { next: nextPath } : {}))

	// the challenge passes, and the account is created
	const signUpByEmail = mock(async (_account: Record<string, unknown>) => ({ error: null }))
	spyOn(authClientModule, "passSignupGate").mockResolvedValue({ ok: true })
	spyOn(authClientModule, "authClient").mockReturnValue({ signUp: { email: signUpByEmail } } as never)
	harness = await renderTestHook(
		() => null,
		() => <SignupPage />,
	)
	const turnstileWidget = sessionLayoutProps.extraFields as React.ReactElement<{
		onVerify: (turnstileToken: string) => void
	}>
	await act(async () => turnstileWidget.props.onVerify("passed-challenge"))
	await act(async () => sessionLayoutProps.onSubmit("jo@example.com", crypto.randomUUID()))
	return { loginHref: sessionLayoutProps.footerHref, emailLinkPath: signUpByEmail.mock.calls[0]?.[0]?.callbackURL }
}

test("a sign-up from an offer comes back to the offer", async () => {
	expect(await signUpWithNextPath("/invite/transfer-1")).toEqual({
		loginHref: "/login?next=%2Finvite%2Ftransfer-1",
		emailLinkPath: "/invite/transfer-1",
	})
})

test("an email's link never repeats an app's sign-in request or leaves the site", async () => {
	// the login page still leads to the app's request
	expect(await signUpWithNextPath("/api/auth/oauth2/authorize?client_id=claude")).toEqual({
		loginHref: "/login?next=%2Fapi%2Fauth%2Foauth2%2Fauthorize%3Fclient_id%3Dclaude",
		emailLinkPath: "/",
	})
	await harness?.close()
	expect((await signUpWithNextPath("/topics/../api/auth/oauth2/authorize?client_id=claude")).emailLinkPath).toBe("/")
	await harness?.close()
	expect((await signUpWithNextPath("/mcp/consent?client_id=claude")).emailLinkPath).toBe("/")
	await harness?.close()
	expect((await signUpWithNextPath("https://example.com/")).emailLinkPath).toBe("/")
	await harness?.close()
	expect((await signUpWithNextPath(null)).emailLinkPath).toBe("/")
})

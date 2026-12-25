// the root layout: the stylesheet, the auth and api clients, the fonts behind the splash screen, the providers, and
// the guards over the screens
import { TopicVideoDialogProvider } from "@carlnotes/core/components/TopicVideoDialogProvider"
import "../global.css"
import { configureApiClient } from "@carlnotes/client/apiClient"
import { authClient } from "@carlnotes/client/authClient"
import { configureDeviceTimeZone } from "@carlnotes/client/deviceTimeZone"
import { configureVoiceClient } from "@carlnotes/client/voiceClient"
import { toTolerantResponseSchema } from "@carlnotes/contracts/tolerantReads"
import { badgeVisitKind } from "@carlnotes/contracts/visitAnalytics"
import { useCommentMentionsLoad } from "@carlnotes/core/hooks/useCommentMentionsLoad"
import { reloadChatRooms, useUpdateBadges } from "@carlnotes/core/hooks/useUpdateBadges"
import { useAppUpdateRequirement } from "@carlnotes/core/stores/appUpdateStore"
import { activateChatAccount } from "@carlnotes/core/stores/chatConversationStore"
import { useIsPodcastPlayerShown } from "@carlnotes/core/stores/podcastEpisodePlayerStore"
import { configureSpokenAudioCache } from "@carlnotes/core/stores/spokenAudioCache"
import { requestTermsAcceptance } from "@carlnotes/core/stores/termsAcceptanceStore"
import { ArchitectsDaughter_400Regular } from "@expo-google-fonts/architects-daughter"
import {
	Karla_400Regular,
	Karla_400Regular_Italic,
	Karla_500Medium,
	Karla_500Medium_Italic,
	Karla_600SemiBold,
	Karla_600SemiBold_Italic,
	Karla_700Bold,
	Karla_700Bold_Italic,
} from "@expo-google-fonts/karla"
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet"
import { PortalHost } from "@rn-primitives/portal"
import * as Sentry from "@sentry/react-native"
import { File } from "expo-file-system"
import { useFonts } from "expo-font"
import { getCalendars } from "expo-localization"
import {
	ErrorBoundary as ExpoErrorBoundary,
	router,
	Stack,
	useGlobalSearchParams,
	useNavigationContainerRef,
	usePathname,
} from "expo-router"
import * as SplashScreen from "expo-splash-screen"
import { type ComponentProps, useEffect, useState } from "react"
import { Alert, AppState, KeyboardAvoidingView, View } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { AppIconBadge } from "@/appIconBadge"
import { apiBaseUrl } from "@/authClient"
import { AppChatPanel } from "@/components/chat/AppChatPanel"
import { SpokenAnswerAudio } from "@/components/chat/SpokenAnswerAudio"
import { clearFileCaches } from "@/components/common/pickedFileCache"
import { PodcastEpisodeAudio } from "@/components/podcast/PodcastEpisodeAudio"
import { PodcastPlayer } from "@/components/podcast/PodcastPlayer"
import { Toaster } from "@/components/primitives/sonner"
import { PushNotifications, PushPermissionSheet } from "@/components/push/PushNotifications"
import { AppUpdateNotice } from "@/components/session/AppUpdateNotice"
import { TermsAcceptanceSheet } from "@/components/session/TermsAcceptanceSheet"
import { mobileApiRequestSettings } from "@/mobileApiRequestSettings"
import { navigationIntegration, reportTolerantReadIssue, startMonitoring } from "@/monitoring"
import { NoteDraftProvider } from "@/providers/NoteDraftProvider"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { TopicResourceInfoProvider } from "@/providers/TopicResourceInfoProvider"
import { useIsSessionRetired } from "@/sessionExit"
import { takeSessionReturnPath } from "@/sessionReturnPath"
import { configureStorePurchases, logOutStoreUser } from "@/storePurchases"
import { restoreTheme } from "@/theme"
import { captureVisit, captureVisitEvent, visitAnalytics } from "@/visitAnalytics"

// hold the splash screen until the fonts and the session load
SplashScreen.preventAutoHideAsync()

// configure crash and route monitoring before the first screen
startMonitoring()

// configure the shared api client once before the first screen renders, after the auth client that its headers read.
// every request sends the stored session cookie, a 401 signs a revoked session out, a 426 opens the update notice, and
// every response parses through the tolerant form of its contract. an error shows as a native alert, and a file part
// posts the bytes of its local file
configureApiClient({
	apiBaseUrl,
	showError: (message) => Alert.alert("CarlNotes", message),
	showMessage: (message) => Alert.alert("CarlNotes", message),
	onTermsOutdated: requestTermsAcceptance,
	toResponseSchema: toTolerantResponseSchema,
	onTolerantReadIssue: reportTolerantReadIssue,
	readNativeFileBytes: (uri) => new File(uri).bytes(),
	...mobileApiRequestSettings,
})

// delete the picked file copies an earlier launch left behind
clearFileCaches()

// read each spoken part's audio as its bytes and its content type
configureVoiceClient({
	readSpokenPartAudio: async (response) => ({
		bytes: new Uint8Array(await response.arrayBuffer()),
		type: response.headers.get("Content-Type") ?? "audio/mpeg",
	}),
})

// configure store purchases at launch with an anonymous id
configureStorePurchases()

// limit the spoken audio cache to 8 MB, about 17 minutes of 64 kbps answers. the phone holds the cache in the app's own
// memory beside a podcast playing in the background
configureSpokenAudioCache({ maxBytes: 8_000_000 })

// read the device calendar's time zone if Hermes's Intl names none
configureDeviceTimeZone({ readTimeZone: () => getCalendars()[0]?.timeZone })

// report route render failures while retaining Expo Router's retry screen
const ReportedExpoErrorBoundary = Sentry.wrapExpoRouterErrorBoundary(ExpoErrorBoundary)
export function ErrorBoundary(errorBoundaryProps: ComponentProps<typeof ExpoErrorBoundary>) {
	// Count each failed screen without its URL, error message or retry arguments.
	useEffect(() => captureVisitEvent("visit_navigation_failed"), [])
	return <ReportedExpoErrorBoundary {...errorBoundaryProps} />
}

function RootLayout() {
	const navigationRef = useNavigationContainerRef()
	const isPodcastPlayerShown = useIsPodcastPlayerShown()
	// restore the saved appearance behind the splash screen
	const [isThemeReady, setIsThemeReady] = useState(false)
	useEffect(() => {
		void restoreTheme().then(() => setIsThemeReady(true))
	}, [])

	// every face of both families in one call. one family name plus a weight then selects the right face
	const [isFontLoaded, fontLoadError] = useFonts([
		{
			fontFamily: "Karla",
			fontDefinitions: [
				{ path: Karla_400Regular, weight: 400 },
				{ path: Karla_400Regular_Italic, weight: 400, style: "italic" },
				{ path: Karla_500Medium, weight: 500 },
				{ path: Karla_500Medium_Italic, weight: 500, style: "italic" },
				{ path: Karla_600SemiBold, weight: 600 },
				{ path: Karla_600SemiBold_Italic, weight: 600, style: "italic" },
				{ path: Karla_700Bold, weight: 700 },
				{ path: Karla_700Bold_Italic, weight: 700, style: "italic" },
			],
		},
		{
			fontFamily: "Architects Daughter",
			fontDefinitions: [{ path: ArchitectsDaughter_400Regular, weight: 400 }],
		},
	])

	// the session, seeded from secure storage before the first read answers. a user sees no loading state
	const { data: session, isPending: isSessionPending } = authClient().useSession()
	const isSessionRetired = useIsSessionRetired(session?.session.id)
	// activate chat state for the current account, and poll its chat mention count and topic invitations while the
	// app is in the foreground and online
	const chatAccountId = isSessionRetired ? null : (session?.user.id ?? null)
	useEffect(() => {
		activateChatAccount(chatAccountId)
		// delete the files one account picked or previewed before the next account
		clearFileCaches()
		// log the store out to an anonymous id once no one is signed in
		if (!chatAccountId) {
			void logOutStoreUser().catch((error) => console.error("store log out failed", error))
		}
	}, [chatAccountId])
	useUpdateBadges(chatAccountId, reloadChatRooms)
	// Gate the initial screen on the first session read. A foreground refresh must keep the navigator and film mounted.
	const [hasLoadedSession, setHasLoadedSession] = useState(!isSessionPending)
	useEffect(() => {
		if (!isSessionPending) {
			setHasLoadedSession(true)
		}
	}, [isSessionPending])
	const isReady = isThemeReady && (isFontLoaded || Boolean(fontLoadError)) && hasLoadedSession

	// attach monitoring after the guarded navigator has mounted
	useEffect(() => {
		if (isReady && Sentry.getClient()) {
			navigationIntegration.registerNavigationContainer(navigationRef)
		}
	}, [isReady, navigationRef])

	// hide the splash screen once the fonts and the session are in
	useEffect(() => {
		if (isReady) {
			SplashScreen.hideAsync()
		}
	}, [isReady])

	// whether an outdated build is waiting on a store update
	const appUpdateRequirement = useAppUpdateRequirement()

	// The protected stack removes sign-in and sign-up on authentication. Wait for that navigation before replacing its destination.
	const currentPath = usePathname()
	useEffect(() => {
		if (!session || !isReady || isSessionRetired || currentPath === "/sign-in" || currentPath === "/sign-up") {
			return
		}
		const path = takeSessionReturnPath()
		if (path) {
			router.replace(path)
		}
	}, [session, isReady, isSessionRetired, currentPath])

	// render nothing until then. no screen flashes a fallback font or the wrong side of the guard
	if (!isReady) {
		return null
	}

	// gate screens by the current session
	const isSignedIn = Boolean(session) && !isSessionRetired
	const userId = isSignedIn ? (session?.user.id ?? null) : null

	// an outdated build shows the update notice in place of every screen
	if (appUpdateRequirement) {
		return (
			<GestureHandlerRootView style={{ flex: 1 }}>
				<TopicFeedProvider userId={userId} canBrowse={false}>
					<AppUpdateNotice minimumVersion={appUpdateRequirement.minimumVersion} />
				</TopicFeedProvider>
			</GestureHandlerRootView>
		)
	}
	return (
		<GestureHandlerRootView style={{ flex: 1 }}>
			<TopicFeedProvider userId={userId} canBrowse={!isSessionRetired}>
				<NoteDraftProvider userId={userId} />
				{/* keep sheet content inside the account's query and search contexts */}
				<BottomSheetModalProvider>
					<TopicResourceInfoProvider userId={userId}>
						<TopicVideoDialogProvider viewerId={userId}>
							<ScreenViewRecorder />
							<AppIconBadge userId={chatAccountId} />
							{/* the phone's push registration for this session, and opening a tapped push */}
							<PushNotifications userId={userId} />
							{/* the Terms acceptance a signed-in user owes once, on whichever screen the session loads */}
							{isSignedIn && <TermsAcceptanceSheet />}
							{/* the notification explanation a first follow or room visit opens */}
							{isSignedIn && <PushPermissionSheet />}
							{/* the podcast episode's player and the hosts' spoken answer player for this account */}
							{!isSessionRetired && (
								<>
									<PodcastEpisodeAudio userId={userId} />
									<SpokenAnswerAudio userId={userId} />
								</>
							)}
							{/* allow public reading while keeping account screens and chat behind sign-in */}
							<KeyboardAvoidingView style={{ flex: 1 }} enabled={isPodcastPlayerShown} behavior="padding">
								<View style={{ flex: 1 }}>
									<Stack screenOptions={{ headerShown: false }}>
										<Stack.Protected guard={!isSessionRetired}>
											<Stack.Screen name="(tabs)" />
											<Stack.Screen name="profiles/[userId]" />
											<Stack.Screen name="teams/[teamId]" />
											<Stack.Screen name="topics/[topicId]" />
											<Stack.Screen name="topics/[topicId]/episodes/[season]/[episodeNumber]" />
											<Stack.Screen name="topics/[topicId]/notes/[noteId]" />
											<Stack.Screen name="teams/[teamId]/notes/[noteId]" />
											<Stack.Screen name="profiles/[userId]/specials/topics" />
											<Stack.Screen name="profiles/[userId]/specials/podcasts" />
											<Stack.Screen name="teams/[teamId]/specials" />
											<Stack.Screen name="specials/index" />
											<Stack.Screen name="specials/day" />
											<Stack.Screen name="plans" />
											<Stack.Screen name="invite/[token]" />
										</Stack.Protected>
										<Stack.Protected guard={isSignedIn}>
											<Stack.Screen name="chat" />
											<Stack.Screen name="account" />
											<Stack.Screen name="activity" />
											<Stack.Screen name="calendar" />
											<Stack.Screen name="teams/index" />
											<Stack.Screen name="teams/[teamId]/chat" />
											<Stack.Screen name="teams/specials" />
											<Stack.Screen name="topics/[topicId]/chat" />
										</Stack.Protected>
										<Stack.Protected guard={!isSignedIn}>
											<Stack.Screen name="sign-in" />
											<Stack.Screen name="sign-up" />
										</Stack.Protected>

										{/* the component browser, in a development build only */}
										<Stack.Protected guard={__DEV__}>
											<Stack.Screen name="storybook" />
										</Stack.Protected>
									</Stack>
									{!isSessionRetired && <AppChatPanel />}
								</View>
								{!isSessionRetired && <PodcastPlayer />}
							</KeyboardAvoidingView>
						</TopicVideoDialogProvider>
					</TopicResourceInfoProvider>
				</BottomSheetModalProvider>
				{/* anchor dropdowns above both screens and the modal provider's sheets */}
				<PortalHost />
				{/* the app's one toast host, above every screen and sheet */}
				<Toaster />
			</TopicFeedProvider>
		</GestureHandlerRootView>
	)
}

// record a screen view per route from the router's own hook, the documented way for expo router. only the path goes.
// a sign-in code or token in a route's params never reaches analytics
function ScreenViewRecorder() {
	const pathname = usePathname()
	const { ref: visitReferrer, badgeKind } = useGlobalSearchParams<{ ref?: string; badgeKind?: string }>()
	const badgeInspectionKind = badgeVisitKind(badgeKind)
	const isBadgeVisit = visitReferrer === "inspection-badge"
	useEffect(() => {
		captureVisit(pathname)
	}, [pathname])
	// count only a badge link to a Topic
	useEffect(() => {
		if (isBadgeVisit && /^\/topics\/[^/]+\/?$/.test(pathname)) {
			captureVisitEvent("visit_inspection_badge_clicked", { kind: badgeInspectionKind })
		}
	}, [pathname, isBadgeVisit, badgeInspectionKind])

	// read the user's unseen Comment Mentions as each screen loads, and never on a timer
	const { data: session } = authClient().useSession()
	useCommentMentionsLoad(session?.user.id, pathname)
	// flush memory-backed events when the app backgrounds
	useEffect(() => {
		const subscription = AppState.addEventListener("change", (state) => {
			if (state !== "active") {
				void visitAnalytics?.flush().catch(() => undefined)
			}
		})
		return () => subscription.remove()
	}, [])
	return null
}

export default Sentry.wrap(RootLayout)

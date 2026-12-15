import { startBrowserMonitoring } from "./browserMonitoring"
import { captureVisit, startVisitAnalytics } from "./visitAnalytics"

// record visits on server-rendered documents, including static docs
void startBrowserMonitoring(
	new URL(location.href),
	import.meta.env.VITE_SENTRY_DSN,
	import.meta.env.PROD && import.meta.env.VITE_DEPLOYMENT_ENVIRONMENT === "prd",
)
void startVisitAnalytics()
captureVisit()

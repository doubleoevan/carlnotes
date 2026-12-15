// Provider names and purposes in the order customers see on Trust.
export const TRUST_SUBPROCESSORS = [
	["Neon", "Database"],
	["Cloudflare", "File storage, network and bot protection"],
	["Northflank", "Hosting"],
	["Anthropic", "AI models"],
	["OpenAI", "AI models and image moderation"],
	["Fireworks AI", "AI models"],
	["Google (Gemini)", "Audio, images and voice"],
	["GitHub", "Repository access"],
	["Exa and Firecrawl", "Public web search and page reading"],
	["Resend", "Email"],
	["Langfuse", "AI call tracing, never your code"],
	["Sentry", "Error tracking"],
	["PostHog", "Product analytics"],
	["Stripe", "Payments"],
	["Expo", "Mobile app updates and push notifications"],
	["RevenueCat", "Subscriptions bought in the mobile app"],
] as const

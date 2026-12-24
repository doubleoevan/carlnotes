// the classes that a package adds to a namespace of another package. its autoload rules map the whole namespace, so the
// namespace alone would also give it the classes of the other package

type AddedClasses = {
	// the namespace that both packages map
	sharedPrefix: string
	// the classes and the namespaces that this package holds below it
	addedPrefixes: string[]
}

// the package of the SMS channel was renamed when Nexmo became Vonage, so each of the two package names can hold the
// classes of both
const VONAGE_CLASSES: AddedClasses = {
	sharedPrefix: "Illuminate\\Notifications\\",
	addedPrefixes: [
		"Channels\\NexmoShortcodeChannel",
		"Channels\\NexmoSmsChannel",
		"Channels\\VonageSmsChannel",
		"Facades\\Vonage",
		"Messages\\NexmoMessage",
		"Messages\\VonageMessage",
		"NexmoChannelServiceProvider",
		"Vonage",
		"VonageChannelServiceProvider",
	],
}

// each package with the classes of all its release lines. the other package has none of these classes in any release
// that can be installed beside it
const ADDED_CLASSES_BY_PACKAGE_NAME = new Map<string, AddedClasses>([
	// packages that add to laravel/framework
	[
		"laravel/legacy-factories",
		{
			sharedPrefix: "Illuminate\\Database\\Eloquent\\",
			addedPrefixes: ["Factory", "FactoryBuilder", "LegacyFactoryServiceProvider"],
		},
	],
	["laravel/nexmo-notification-channel", VONAGE_CLASSES],
	[
		"laravel/slack-notification-channel",
		{
			sharedPrefix: "Illuminate\\Notifications\\",
			addedPrefixes: [
				"Channels\\SlackWebhookChannel",
				"Messages\\SlackAttachment",
				"Messages\\SlackAttachmentField",
				"Messages\\SlackMessage",
				"Slack\\",
				"SlackChannelServiceProvider",
				"SlackNotificationRouterChannel",
			],
		},
	],
	["laravel/vonage-notification-channel", VONAGE_CLASSES],

	// plugins that add to filament/filament and its component packages
	[
		"filament/spatie-laravel-media-library-plugin",
		{
			sharedPrefix: "Filament\\",
			addedPrefixes: [
				"Forms\\Components\\RichEditor\\FileAttachmentProviders\\SpatieMediaLibraryFileAttachmentProvider",
				"Forms\\Components\\SpatieMediaLibraryFileUpload",
				"Forms\\Components\\SpatieMediaLibraryMultipleFileUpload",
				"Infolists\\Components\\SpatieMediaLibraryImageEntry",
				"SpatieLaravelMediaLibraryPlugin\\",
				"Support\\Concerns\\HasMediaFilter",
				"Tables\\Columns\\SpatieMediaLibraryImageColumn",
			],
		},
	],
	[
		"filament/spatie-laravel-settings-plugin",
		{
			sharedPrefix: "Filament\\",
			addedPrefixes: [
				"Commands\\Aliases\\MakeSettingsPageCommand",
				"Commands\\FileGenerators\\SettingsPageClassGenerator",
				"Commands\\MakeSettingsPageCommand",
				"Pages\\SettingsPage",
				"SpatieLaravelSettingsPluginServiceProvider",
			],
		},
	],
	[
		"filament/spatie-laravel-tags-plugin",
		{
			sharedPrefix: "Filament\\",
			addedPrefixes: [
				"Forms\\Components\\SpatieTagsInput",
				"Infolists\\Components\\SpatieTagsEntry",
				"SpatieLaravelTagsPlugin\\",
				"Tables\\Columns\\SpatieTagsColumn",
			],
		},
	],

	// packages that add to the PSR packages of the same namespace
	[
		"psr/http-factory",
		{
			sharedPrefix: "Psr\\Http\\Message\\",
			addedPrefixes: [
				"RequestFactoryInterface",
				"ResponseFactoryInterface",
				"ServerRequestFactoryInterface",
				"StreamFactoryInterface",
				"UploadedFileFactoryInterface",
				"UriFactoryInterface",
			],
		},
	],
	["psr/http-server-middleware", { sharedPrefix: "Psr\\Http\\Server\\", addedPrefixes: ["MiddlewareInterface"] }],
])

/**
 * Lists the prefixes that a package's classes start with. A package that adds classes to a namespace of another package
 * has the names of those classes in place of the namespace.
 */
export function listOwnClassPrefixes(packageName: string, mappedPrefix: string): string[] {
	const addedClasses = ADDED_CLASSES_BY_PACKAGE_NAME.get(packageName)
	return addedClasses?.sharedPrefix === mappedPrefix
		? addedClasses.addedPrefixes.map((addedPrefix) => `${mappedPrefix}${addedPrefix}`)
		: [mappedPrefix]
}

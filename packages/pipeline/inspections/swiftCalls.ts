import { posix } from "node:path"
import type { PackageCoverageGap } from "@carlnotes/contracts/inspectionPackageChanges"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { PackageUsage } from "./packageCallSites"
import type { PackageDependency } from "./packageDependencies"
import publicPackageModules from "./swift-package-modules.json"
import { swiftWorkspace } from "./swiftPaths"

const platformModules = new Set(
	`Swift Foundation FoundationEssentials FoundationNetworking FoundationXML FoundationInternationalization
FoundationModels Dispatch Darwin Glibc Musl Bionic Android WinSDK CRT ucrt WASILibc os OSLog ObjectiveC XCTest
Testing RegexBuilder Observation Synchronization Distributed _Concurrency _StringProcessing Cxx CxxStdlib Builtin
System SwiftOnoneSupport _Differentiation PackageDescription PackagePlugin CompilerPluginSupport PlaygroundSupport
Playgrounds DeveloperToolsSupport XcodeKit XCTestCase _Testing_Foundation SwiftShims MachO Mach SwiftUI SwiftUICore
UIKit AppKit Cocoa Combine CoreData CloudKit WebKit CoreGraphics CoreFoundation CoreLocation CoreLocationUI MapKit
QuartzCore AVFoundation AVKit AVFAudio AVRouting CoreMedia CoreVideo CoreAudio CoreAudioKit CoreAudioTypes
AudioToolbox AudioUnit AudioVideoBridging VideoToolbox MediaPlayer MediaAccessibility MediaLibrary MediaExtension
MediaSetup Photos PhotosUI PhotoKit ImageIO ImageCaptureCore CoreImage CoreText CoreML CreateML CreateMLComponents
Vision VisionKit NaturalLanguage Speech SoundAnalysis ShazamKit Translation Metal MetalKit MetalFX
MetalPerformanceShaders MetalPerformanceShadersGraph MetalPerformancePrimitives ModelIO SceneKit SpriteKit
GameplayKit GameKit GameController GameSave GLKit OpenGLES OpenGL RealityKit RealityFoundation RealityKitContent
ARKit RoomPlan CompositorServices Spatial simd Accelerate Compression UserNotifications UserNotificationsUI
WidgetKit ActivityKit AppIntents AppIntentsTesting Intents IntentsUI SiriKit TipKit Charts SwiftData StoreKit
StoreKitTest PassKit ApplePayMerchandisingUI Wallet FinanceKit FinanceKitUI ProximityReader ProximityReaderUI
Network NetworkExtension Security SecurityFoundation SecurityInterface CryptoKit CryptoTokenKit CommonCrypto
LocalAuthentication LocalAuthenticationEmbeddedUI AuthenticationServices DeviceCheck AppTrackingTransparency
AdSupport AdServices iAd AdAttributionKit SafariServices SafariServicesUI LinkPresentation UniformTypeIdentifiers
MobileCoreServices CoreServices CoreSpotlight QuickLook QuickLookUI QuickLookThumbnailing QuickLookThumbnail PDFKit
Quartz FileProvider FileProviderUI Contacts ContactsUI ContactProvider AddressBook AddressBookUI EventKit
EventKitUI MessageUI Messages IdentityLookup IdentityLookupUI IdentityDocumentServices IdentityDocumentServicesUI
Social Accounts CallKit PushKit PushToTalk CarPlay CarKey CoreBluetooth CoreNFC CoreMotion CoreHaptics
CoreTelephony CoreTransferable CoreMIDI CoreWLAN CoreMediaIO NearbyInteraction MultipeerConnectivity
ExternalAccessory HealthKit HealthKitUI WorkoutKit HomeKit Matter MatterSupport ThreadNetwork SensorKit WeatherKit
BackgroundTasks BackgroundAssets WatchKit WatchConnectivity ClockKit
JournalingSuggestions ManagedSettings ManagedSettingsUI FamilyControls DeviceActivity ScreenTime ScreenCaptureKit
ScreenSaver ReplayKit SharedWithYou SharedWithYouCore GroupActivities SafetyKit SensitiveContentAnalysis
JavaScriptCore SQLite3 ServiceManagement SystemConfiguration SystemExtensions IOKit IOBluetooth IOBluetoothUI
IOSurface IOUSBHost DriverKit Hypervisor Virtualization vmnet Carbon ApplicationServices CFNetwork DiskArbitration
DiscRecording OpenDirectory Collaboration InstantMessage InputMethodKit InstallerPlugins Automator OSAKit
AppleScriptObjC ScriptingBridge LatentSemanticMapping PreferencePanes ExceptionHandling ExtensionKit
ExtensionFoundation EndpointSecurity Endpoint Tcl Python Kernel libkern notify libproc xpc XPC launchd asl
MetricKit OSAKit Symbols TVUIKit TVMLKit TVServices TabletopKit VideoSubscriberAccount BusinessChat BusinessChatUI
ClassKit AutomaticAssessmentConfiguration AssetsLibrary Twitter NewsstandKit NotificationCenter EnergyKit Cinematic
LiveCommunicationKit LockedCameraCapture ImagePlayground VisualIntelligence WritingTools PermissionKit PaperKit
TelephonyMessagingKit AlarmKit GeoToolbox DockKit Evaluation AccessorySetupKit AccessoryNotifications
AccessoryTransportExtension AppDataTransfer DeclaredAgeRange RelevanceKit MediaIntelligence BrowserEngineKit
BrowserEngineCore BrowserKit SwiftUI_Previews SecureElementCredential StickerKit StickerFoundation MarketplaceKit
PHASE Assignments AGL FSKit LightweightCodeRequirements TranslationUIProvider SFSafariViewController
WebKit_Private`.split(/\s+/),
)
const publicModules: Readonly<Record<string, readonly string[]>> = publicPackageModules

// Look up exact coordinates, including public packages with no exported modules.
export function swiftModules(coordinate: string): readonly string[] | undefined {
	if (!coordinate.startsWith("github.com/")) {
		return
	}
	return publicModules[coordinate.slice("github.com/".length)]
}

// Reserve the names of targets that belong to this project.
function localModules(manifest: PackageUsage["packageManifests"][number]): string[] {
	if (manifest.manifestKind === "swift") {
		return manifest.package.targets.map((target) => target.name)
	}
	if (manifest.manifestKind === "xcode") {
		// Exclude targets declared by this workspace.
		return manifest.project.targets.flatMap((target) => [target.name, ...target.moduleNames])
	}
	return []
}

// Match a qualified call only to a package declared for the project that owns the file.
export function bindSwiftCalls(
	usage: PackageUsage,
	dependencies: PackageDependency[],
	gaps: PackageCoverageGap[],
	podModules: ReadonlyMap<PackageDependency, readonly string[]> = new Map(),
): void {
	const owners = moduleOwners(dependencies, podModules)
	const workspaces = workspaceModules(usage)
	const unresolvedFiles = new Set<string>()
	// Keep the same workspace boundary for observed calls and missing calls.
	function ownersForFile(filePath: string, moduleName: string, workspace: string | undefined) {
		return nearbyOwners(filePath, owners.get(moduleName)).filter(
			(owner) => owner.ecosystem === "cocoapods" || owner.workspace === workspace,
		)
	}
	for (const site of usage.packageCallSites) {
		// Ignore non-Swift calls and platform modules.
		if (site.ecosystem !== "swift" || platformModules.has(site.packageName)) {
			continue
		}
		const workspace = owningSwiftWorkspace(workspaces, site.filePath)
		if (workspace && workspaces.get(workspace)?.has(site.packageName)) {
			continue
		}
		// Resolve the import among dependencies declared near this file.
		const candidates = ownersForFile(site.filePath, site.packageName, workspace)
		const [dependency] = candidates
		if (dependency && candidates.every((candidate) => candidate.packageName === dependency.packageName)) {
			for (const owner of candidates) {
				owner.packageCallSites.push({
					filePath: site.filePath,
					symbolName: site.symbolName,
					line: site.line,
					api: site.api,
				})
			}
		} else {
			unresolvedFiles.add(site.filePath)
		}
	}
	reportLimitedSwiftCalls(usage, gaps, (filePath, moduleName) =>
		ownersForFile(filePath, moduleName, owningSwiftWorkspace(workspaces, filePath)),
	)
	// Never disclose an unproved package in a gap.
	for (const filePath of unresolvedFiles) {
		gaps.push({ filePath, packageCoverageReason: "Could not identify one public package for this Swift import." })
	}
}

function reportLimitedSwiftCalls(
	usage: PackageUsage,
	gaps: PackageCoverageGap[],
	ownersForFile: (filePath: string, moduleName: string) => PackageDependency[],
) {
	// Keep partial call lists usable and report the limit once per file.
	const limitedFiles = new Set<string>()
	for (const { ecosystem, filePath, packageName } of usage.incompletePackages) {
		if (ecosystem !== "swift") {
			continue
		}
		limitedFiles.add(filePath)
		// Mark even a module whose first call fell after the cutoff.
		for (const owner of ownersForFile(filePath, packageName)) {
			owner.isPackageCallCoverageIncomplete = true
		}
	}
	for (const filePath of limitedFiles) {
		gaps.push({ filePath, packageCoverageReason: "This file exceeded the Swift call limit. Some uses may be missing." })
	}
}

type ModuleOwner = Pick<PackageDependency, "workspace" | "packageName">

function nearbyOwners<T extends ModuleOwner>(path: string, owners?: Set<T>): T[] {
	const candidates = [...(owners ?? [])].filter(
		({ workspace }) => workspace === "." || path.startsWith(workspace + "/"),
	)
	const nearest = Math.max(
		...candidates.map((dependency) => (dependency.workspace === "." ? 0 : dependency.workspace.length)),
	)
	return candidates.filter((dependency) => (dependency.workspace === "." ? 0 : dependency.workspace.length) === nearest)
}

// Index public modules by the full declared repository.
function moduleOwners<T extends ModuleOwner>(
	dependencies: T[],
	podModules: ReadonlyMap<T, readonly string[]> = new Map(),
) {
	const owners = new Map<string, Set<T>>()
	// Preserve duplicate module names until the workspace has ruled out other owners.
	for (const dependency of dependencies) {
		for (const name of podModules.get(dependency) ?? swiftModules(dependency.packageName) ?? []) {
			owners.getOrInsertComputed(name.replace(/^\./, ""), () => new Set()).add(dependency)
		}
	}
	return owners
}

function owningSwiftWorkspace(workspaces: Map<string, Set<string>>, file: string) {
	let root = posix.dirname(file)
	for (;;) {
		// Stop looking for names at the nearest project.
		if (workspaces.has(root)) {
			return root
		}
		if (root === posix.dirname(root)) {
			return
		}
		// Walk upward only until the nearest Swift project.
		root = posix.dirname(root)
	}
}

function workspaceModules(usage: PackageUsage) {
	const workspaces = new Map<string, Set<string>>()
	for (const manifest of usage.packageManifests) {
		if (manifest.manifestKind !== "xcode" && manifest.manifestKind !== "swift") {
			continue
		}
		// Limit target visibility to the project that owns the importing source.
		const targets = workspaces.getOrInsertComputed(swiftWorkspace(manifest.path), () => new Set())
		for (const name of localModules(manifest)) {
			targets.add(name)
		}
	}
	return workspaces
}

// Bind unqualified uses through the exact module import and its nearest declaring project.
export function swiftImportPaths<T extends ModuleOwner>(usage: InspectionSourceRead, dependencies: T[]) {
	const paths = new Map<T, Set<string>>()
	if (!usage.swiftImports?.size || !dependencies.length) {
		return paths
	}
	// Index each project and its packages once for all imports.
	const workspaces = workspaceModules(usage)
	const owners = moduleOwners(dependencies)
	for (const [path, importedModules] of usage.swiftImports) {
		const workspace = owningSwiftWorkspace(workspaces, path)
		if (!workspace) {
			continue
		}
		// Reject local targets, platform modules and packages from another project.
		const targets = workspaces.get(workspace)
		for (const moduleName of importedModules) {
			if (targets?.has(moduleName) || platformModules.has(moduleName)) {
				continue
			}
			// Resolve the owner within this project before adding an importing file.
			const candidates = nearbyOwners(path, owners.get(moduleName))
			const [owner] = candidates
			// Keep only files with one matching package in the same workspace.
			if (owner && owner.workspace === workspace && candidates.length === 1) {
				paths.getOrInsertComputed(owner, () => new Set()).add(path)
			}
		}
	}
	return paths
}

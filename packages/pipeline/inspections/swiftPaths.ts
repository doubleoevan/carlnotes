import { posix } from "node:path"

export function swiftWorkspace(path: string) {
	return posix.dirname(path).replace(/(?:^|\/)[^/]+\.xcodeproj$/, "") || "."
}

// Keep version-specific SwiftPM declarations and both Xcode project formats together.
export const swiftProjectPattern = /(?:^|\/)(?:Package(?:@swift-[^/]+)?\.swift|project\.(?:pbxproj|xcproj))$/
export const swiftMetadataPattern = /(?:^|\/)(?:Package\.resolved|Podfile(?:\.lock)?)$/

// Recognize conventional test suites even without project metadata.
export function isSwiftTest(path: string): boolean {
	return path.endsWith(".swift") && /(?:Tests\.swift$|(?:^|\/)(?:[^/]*UITests|Tests|UI Tests|[^/]+Tests)\/)/.test(path)
}

// Apply the larger metadata limits only to Xcode project files.
export function swiftProjectLimit(path: string): number | undefined {
	if (/(?:^|\/)project\.pbxproj$/.test(path)) {
		return 4_000_000
	}
	return /(?:^|\/)project\.xcproj$/.test(path) ? 2_000_000 : undefined
}

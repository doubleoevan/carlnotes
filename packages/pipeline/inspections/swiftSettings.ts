import type { NamedSetting } from "./namedSettings"
import { swiftMetadataPattern, swiftProjectPattern } from "./swiftPaths"

const swiftSetting =
	/\b(?:let\s+|var\s+)?([\w.]*?(?:key|token|secret|password|credential|passphrase)[\w.]*)(?:\[[^\]\r\n]+\])*"?[ \t]*(?::\s*(?:String|NSString)\??\s*)?=(?!=)[ \t]*(?:"((?:[^"\\\r\n]|\\.)+)"|'([^'\r\n]+)'|([^\s;,"'(){}]+))/gi
const plistSetting =
	/<key>\s*([^<>]*(?:key|token|secret|password|credential|passphrase)[^<>]*)<\/key>\s*<(?:string|data)>([^<>]+)<\//gi
const remote = /(?:[a-z][\w+.-]{1,15}(?::|%3a)(?:\/|%2f|\\\/){2}|git@|github\.com[/:])[^\s"'<>,;)]+/gi

export function isSwiftSettingFile(path: string): boolean {
	return swiftProjectPattern.test(path) || swiftMetadataPattern.test(path) || /\.(?:xcconfig|plist)$/.test(path)
}

const projectSecret =
	/"([\w.-]*(?:key|token|secret|password|credential|passphrase)[\w.-]*)"\s*:\s*"((?:[^"\\\r\n]|\\.)*)"/gi

// Withhold binary settings and incomplete credential values.
export function hasUnreadableSwiftSettings(path: string, text: string): boolean {
	if (!isSwiftSettingFile(path)) {
		return false
	}
	if (text.startsWith("bplist") || text.includes("\0") || text.includes("\uFFFD")) {
		return true
	}
	// Check that every sensitive XML key has one complete value.
	if (/\.plist$/i.test(path)) {
		return /<key>\s*[^<>]*(?:key|token|secret|password|credential|passphrase)[^<>]*<\/key>/i.test(
			text.replace(plistSetting, ""),
		)
	}
	// Withhold unfinished assignments and continuation lines from excerpts.
	return (
		/\.xcconfig$/i.test(path) &&
		/(?:key|token|secret|password|credential|passphrase)[\w.]*(?:\[[^\]\r\n]+\])*"?[ \t]*=[ \t]*(?:[^\r\n]*\\[ \t]*$|"[^"\r\n]*$|'[^'\r\n]*$)/im.test(
			text,
		)
	)
}

// Preserve line numbers and keep declarations available to the local secrets scanner.
export function swiftSettings(text: string, path: string): NamedSetting[] {
	const settings: NamedSetting[] = []
	for (const pattern of [swiftSetting, plistSetting, projectSecret]) {
		for (const [, settingName, quoted, single, plain] of text.matchAll(pattern)) {
			// A bare Swift value may be a property reference or a counter shared by many files.
			const settingValue = quoted ?? single ?? (path.endsWith(".swift") ? undefined : plain)
			if (settingName && settingValue && settingValue !== "$" && !/^\$[({]/.test(settingValue)) {
				// Record the setting name beside its masked value.
				settings.push({ settingName, settingValue, isCredentialPlace: true })
			}
		}
	}
	return settings
}

// Collect copies even when they appear outside the file that declares a dependency.
function collectAddress(address: string, values: Set<string>): void {
	values.add(address)
	const normalized = address
		.replaceAll("\\/", "/")
		.replace(/%([a-f0-9]{2})/gi, (_, byte: string) => String.fromCharCode(Number.parseInt(byte, 16)))
	values.add(normalized)
	// Cover credentials, query tokens and the same repository written in another Git transport.
	const path = normalized
		.split(/[?#]/)[0]
		?.replace(/^.*?@/, "")
		.replace(/^.*?:\/\//, "")
		.replace(/\.git$/i, "")
	const coordinate = path?.match(/^[^/:]+[/:]([^/]+\/[^/]+)$/)?.[1]
	if (coordinate) {
		// Match the same private address in ordinary source.
		values.add(coordinate)
	}
	for (const match of normalized.matchAll(/(?:[?&][\w-]+=|:\/\/(?:[^/@:]*:)?)([^/@?&#]+)(?=@|&|$)/g)) {
		if (match[1]) {
			values.add(match[1])
		}
	}
}

// Use one local inventory per snapshot. Never use host visibility to authorize a package address.
const masks = new WeakMap<ReadonlyMap<string, string>, string[]>()
export function swiftMasks(files: ReadonlyMap<string, string>): string[] {
	return masks.getOrInsertComputed(files, () => {
		const values = new Set<string>()
		for (const [path, text] of files) {
			// Inspect only Swift settings and source files.
			if (!isSwiftSettingFile(path) && !path.endsWith(".swift")) {
				continue
			}
			for (const { settingValue } of swiftSettings(text, path)) {
				values.add(settingValue)
			}
			// Collect credentials from build settings only.
			if (!isSwiftSettingFile(path)) {
				continue
			}
			// Mask complete addresses before replacing any smaller substrings.
			for (const [address] of text.matchAll(remote)) {
				collectAddress(address, values)
			}
		}
		return [...values].sort((a, b) => b.length - a.length)
	})
}

export function maskSwiftSettings(path: string, text: string): string {
	if (hasUnreadableSwiftSettings(path, text)) {
		return "[redacted]"
	}
	// Remove project addresses and both OpenStep and JSON settings.
	const masked = text
		.replace(remote, "[redacted]")
		.replace(swiftSetting, "$1 = [redacted]")
		.replace(projectSecret, '"$1": "[redacted]"')
	return masked.replace(plistSetting, (match) =>
		match.replace(
			/(<(?:string|data)>)([^<]+)/i,
			(_all, start: string, value: string) => start + value.replace(/[^\r\n]+/g, "[redacted]"),
		),
	)
}

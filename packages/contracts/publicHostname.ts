/** Accepts public HTTP hostnames only. Never retain an origin, path or credential. */
export function publicHostname(hostInput: string | null): string | undefined {
	if (!hostInput || !URL.canParse(hostInput)) {
		return
	}

	// normalize case and remove the trailing DNS dot
	const parsedUrl = new URL(hostInput)
	const normalizedHostname = parsedUrl.hostname.toLowerCase().replace(/\.$/, "")

	// check the scheme, credentials and public domain labels
	if (
		!["http:", "https:"].includes(parsedUrl.protocol) ||
		parsedUrl.username ||
		parsedUrl.password ||
		normalizedHostname.length > 253 ||
		!/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$/.test(
			normalizedHostname,
		) ||
		// exclude residential networks and reserved domain suffixes
		/(?:^|\.)home\.arpa$/.test(normalizedHostname) ||
		/\.(local|localhost|internal|lan|test|invalid|example|home|onion)$/.test(normalizedHostname)
	) {
		// reject nonpublic hosts and malformed URLs
		return
	}
	return normalizedHostname
}

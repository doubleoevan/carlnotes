// the rule a suggested reply passes before a composer shows it: one short line that holds nothing that could reach
// someone or name a place to read

import { SUGGESTED_REPLY_CHARS } from "./chat"

// an at sign anywhere, which covers an email address and an account handle, a web address with a scheme or www, and
// any dotted name that ends in letters, which covers a bare domain under any top-level domain
const AT_SIGN_PATTERN = /@/
const URL_PATTERN = /\b(?:[a-z][a-z0-9+.-]*:\/|www\.)/i
const DOMAIN_PATTERN = /[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/u

// A suggestion cannot give blanket consent to an unspecified set of actions.
const BLANKET_CONSENT = /^(?:yes[, ]+)?(?:all of (?:it|them|the above)|everything|all options)(?:,? please)?[.!]?$/i
const BROKEN_ALTERNATIVES = /(?:^[^{]*\}[^{}]*\{|\}\s*\{[^}]*$)/u

/**
 * Returns the suggestion with its whitespace collapsed, or null for one that is empty, a null marker, past the length a composer
 * shows, or that holds an email, a web address, a dotted name, or an account handle.
 */
export function toSafeSuggestedReply(suggestedReply: string | null | undefined): string | null {
	// one line, inside the composer's limit, with a lookalike such as a fullwidth at sign folded to its plain form first
	const text = suggestedReply?.normalize("NFKC").replace(/\s+/g, " ").trim() ?? ""
	if (!text || /^["']?null["']?$/i.test(text) || text.length > SUGGESTED_REPLY_CHARS) {
		return null
	}

	// Keep contact details, blanket consent and broken alternatives out of the composer.
	const isUnsafe = [AT_SIGN_PATTERN, URL_PATTERN, DOMAIN_PATTERN, BLANKET_CONSENT, BROKEN_ALTERNATIVES].some(
		(pattern) => pattern.test(text),
	)
	return isUnsafe ? null : text
}

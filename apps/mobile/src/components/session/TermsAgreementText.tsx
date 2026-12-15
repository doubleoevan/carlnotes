import { SITE_URL, TRUST_LINK } from "@carlnotes/contracts/site"
import { TERMS_AGREEMENT_COPY } from "@carlnotes/core/lib/sessionCopy"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Text } from "@/components/primitives/text"
import { STANDALONE_LEGAL_LINK_CLASS } from "@/sectionClasses"

/**
 * Says that continuing accepts the Terms and the Privacy Policy, with both linked: by any sign-in path, as the web's
 * session pages do above their footer link, and by a purchase under the Plans screen's renewal line.
 */
export function TermsAgreementText() {
	return (
		<View className="mt-4 items-center">
			{/* Trust sits outside the sentence that names the policies being accepted. */}
			<View className="flex-row flex-wrap items-center justify-center">
				<Text className="text-center text-xs text-muted-foreground">{TERMS_AGREEMENT_COPY.prompt}</Text>
				<AnchorLink href={`${SITE_URL}/terms`} accessibilityLabel={TERMS_AGREEMENT_COPY.termsLink}>
					<Text className="text-xs text-link">{TERMS_AGREEMENT_COPY.termsLink}</Text>
				</AnchorLink>
				<Text className="text-center text-xs text-muted-foreground">{TERMS_AGREEMENT_COPY.joiner}</Text>
				<AnchorLink href={`${SITE_URL}/privacy`} accessibilityLabel={TERMS_AGREEMENT_COPY.privacyLink}>
					<Text className="text-xs text-link">{TERMS_AGREEMENT_COPY.privacyLink}</Text>
				</AnchorLink>
				<Text className="text-center text-xs text-muted-foreground">{TERMS_AGREEMENT_COPY.ending}</Text>
			</View>
			<AnchorLink
				href={`${SITE_URL}${TRUST_LINK.href}`}
				accessibilityLabel={TRUST_LINK.label}
				className={STANDALONE_LEGAL_LINK_CLASS}
			>
				<Text className="text-xs text-link">{TRUST_LINK.label}</Text>
			</AnchorLink>
		</View>
	)
}

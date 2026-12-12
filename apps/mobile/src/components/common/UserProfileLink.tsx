import type { ProfileIdentity } from "@carlnotes/contracts/profiles"
import { toProfilePath } from "@carlnotes/contracts/seo"
import { toUserAvatarImagePath } from "@/apiImages"
import { Avatar } from "@/components/branding/Avatar"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { Text } from "@/components/primitives/text"
import { AnchorLink } from "./AnchorLink"

/**
 * Opens a user's native profile with the same avatar and username as the web byline.
 */
export function UserProfileLink({
	user,
	displayName = user.username,
}: {
	user: ProfileIdentity
	displayName?: string
}) {
	return (
		<AnchorLink
			href={toProfilePath(user.userId)}
			accessibilityLabel={displayName}
			className="min-h-6 self-start flex-row items-center gap-2"
			hitSlop={toTouchTargetHitSlop(24)}
		>
			<Avatar
				ownerId={user.userId}
				name={user.username}
				imageUrl={toUserAvatarImagePath(user.userId, user.avatarVersion)}
			/>
			<Text className="shrink text-sm text-link">{displayName}</Text>
		</AnchorLink>
	)
}

// the dependency pin rules: .bun-version and rust-toolchain.toml name the Dockerfile's Bun and Rust versions,
// the lockfile installs every patched package version and docker-compose.yml runs infra/litellm/Dockerfile's base image

// the tag of an oven/bun image on a Dockerfile's FROM line, after any flag and up to the digest
const BUN_IMAGE_TAG_PATTERN = /^FROM\s+(?:--\S+\s+)*oven\/bun:([^@\s]+)/gm

// the version that a rust image's tag starts with or that an ENV line sets RUSTUP_TOOLCHAIN to.
// the ENV line may use = or a space, quote the version and follow other variables or a line continuation
const DOCKERFILE_RUST_VERSION_PATTERN =
	/^(?:FROM\s+(?:--\S+\s+)*rust:|ENV[\s\\]+(?:\w+=(?:"[^"]*"|'[^']*'|\S+)[\s\\]+)*RUSTUP_TOOLCHAIN(?:=|[ \t]+)["']?)(\d+(?:\.\d+)*)/gm

// a LiteLLM image with its tag and its digest, on a compose file's image line and on a Dockerfile's FROM line after
// any flag
const COMPOSE_LITELLM_IMAGE_PATTERN = /^\s*image:\s*["']?([^\s"']*litellm[^\s"']*)/gm
const DOCKERFILE_LITELLM_IMAGE_PATTERN = /^FROM\s+(?:--\S+\s+)*(\S*litellm\S*)/gm

// the text of .bun-version, and the text of the Dockerfile
type ToBunVersionViolationsOptions = { bunVersionText: string; dockerfileText: string }

// the text of the crate's rust-toolchain.toml and the text of the Dockerfile
type ToRustToolchainViolationsOptions = { toolchainText: string; dockerfileText: string }

// the keys of the root package.json's patchedDependencies, and every package version the lockfile installs
type ToPatchedDependencyViolationsOptions = { patchedDependencyKeys: string[]; installedPackageVersions: Set<string> }

// the text of docker-compose.yml, and the text of infra/litellm/Dockerfile
type ToLiteLLMImageViolationsOptions = { composeText: string; dockerfileText: string }

/**
 * Returns one line for each oven/bun tag in the Dockerfile that differs from .bun-version, naming both versions, or one
 * line if the Dockerfile has no oven/bun stage.
 */
export function toBunVersionViolations({ bunVersionText, dockerfileText }: ToBunVersionViolationsOptions): string[] {
	// the pinned version, and each tag the Dockerfile's oven/bun stages name
	const bunVersion = bunVersionText.trim()
	const imageTags = toDistinctCaptures(dockerfileText, BUN_IMAGE_TAG_PATTERN)
	if (imageTags.length === 0) {
		return ["the Dockerfile has no FROM oven/bun line to compare .bun-version with"]
	}

	// name both versions for each tag that differs
	return imageTags
		.filter((imageTag) => imageTag !== bunVersion)
		.map(
			(imageTag) =>
				`.bun-version pins Bun ${bunVersion} and the Dockerfile's oven/bun tag is ${imageTag}. pin both to one version`,
		)
}

/**
 * Returns a line for each Dockerfile Rust version that differs from the pinned toolchain or for a missing version.
 */
export function toRustToolchainViolations({
	toolchainText,
	dockerfileText,
}: ToRustToolchainViolationsOptions): string[] {
	// the pinned toolchain and each version that the Dockerfile's rust stages name
	const pinnedToolchainVersion = (Bun.TOML.parse(toolchainText) as { toolchain?: { channel?: string } }).toolchain
		?.channel
	const dockerfileRustVersions = toDistinctCaptures(dockerfileText, DOCKERFILE_RUST_VERSION_PATTERN)
	if (!pinnedToolchainVersion || dockerfileRustVersions.length === 0) {
		return ["rust-toolchain.toml has no channel, or the Dockerfile has no FROM rust line to compare it with"]
	}

	// name the pinned version and the Dockerfile's version for each Dockerfile version that differs
	return dockerfileRustVersions
		.filter((dockerfileRustVersion) => dockerfileRustVersion !== pinnedToolchainVersion)
		.map(
			(dockerfileRustVersion) =>
				`rust-toolchain.toml pins Rust ${pinnedToolchainVersion} and the Dockerfile names Rust ${dockerfileRustVersion}. pin both to one version`,
		)
}

/**
 * Returns one line for each patchedDependencies key that names a package version the lockfile does not install.
 */
export function toPatchedDependencyViolations({
	patchedDependencyKeys,
	installedPackageVersions,
}: ToPatchedDependencyViolationsOptions): string[] {
	return patchedDependencyKeys
		.filter((patchedDependencyKey) => !installedPackageVersions.has(patchedDependencyKey))
		.map(
			(patchedDependencyKey) =>
				`patchedDependencies names ${patchedDependencyKey}, a version the lockfile does not install, so its patch is not applied. pin the package back to that version, or make the patch again for the installed version`,
		)
}

/**
 * Returns one line for each LiteLLM image docker-compose.yml runs that is not the image infra/litellm/Dockerfile
 * starts from, tag and digest alike, naming both images, or one line for a file that names no LiteLLM image.
 */
export function toLiteLLMImageViolations({ composeText, dockerfileText }: ToLiteLLMImageViolationsOptions): string[] {
	// each LiteLLM image the dev stack runs, and each one production's image starts from
	const composeImages = toDistinctCaptures(composeText, COMPOSE_LITELLM_IMAGE_PATTERN)
	const dockerfileImages = toDistinctCaptures(dockerfileText, DOCKERFILE_LITELLM_IMAGE_PATTERN)

	// a file that names no LiteLLM image leaves nothing to compare
	if (composeImages.length === 0) {
		return ["docker-compose.yml has no LiteLLM image line to compare with infra/litellm/Dockerfile"]
	}
	if (dockerfileImages.length === 0) {
		return ["infra/litellm/Dockerfile has no FROM line for a LiteLLM image to compare docker-compose.yml with"]
	}

	// name both images for each pair that differs
	return composeImages.flatMap((composeImage) =>
		dockerfileImages
			.filter((dockerfileImage) => dockerfileImage !== composeImage)
			.map(
				(dockerfileImage) =>
					`docker-compose.yml runs LiteLLM ${composeImage} and infra/litellm/Dockerfile starts from ${dockerfileImage}. pin both to one tag and digest`,
			),
	)
}

// each distinct text the pattern captures in a file's text
function toDistinctCaptures(fileText: string, capturePattern: RegExp): string[] {
	return [...new Set([...fileText.matchAll(capturePattern)].map(([, capture]) => capture ?? ""))]
}

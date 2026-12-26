// merge a POM with its parents, nearest first, and resolve the properties of the merged model
import type { MavenPom } from "@carlnotes/contracts/sourceReaderManifests"
import { isPublishedPom, type MavenArtifact, toMavenPackageName } from "./mavenRegistry"

// how many properties one text resolves through, one inside another
const MAX_PROPERTY_DEPTH = 8
// no coordinate is longer, as a build file writes it or with its properties resolved
const MAX_TEXT_LENGTH = 256

/** A line of a repository file that a report can cite. A published POM has no such line. */
export type DeclarationLine = { filePath: string; line: number }

/** The value of each property that one file sets, by the property's name. */
export type ModelProperties = Map<string, { propertyValue: string; declaredAt?: DeclarationLine }>

type MavenDependency = MavenPom["managedDependencies"][number]
export type ManagedDependency = MavenDependency & { declaredAt?: DeclarationLine }

/** The parent that the last repository POM of a lineage names, which no repository file holds. */
type PublishedParent = MavenArtifact & { version: string; declaredAt: DeclarationLine }

/** Properties and the values that they resolve to. A property resolves once. */
export type PropertyModel = {
	// the properties of each file, the nearest file first. the first file that sets a name decides its value
	propertyLayers: ModelProperties[]
	resolvedProperties: Map<string, ResolvedText | undefined>
}

/** A POM with everything that it inherits. */
export type MavenModel = PropertyModel & {
	// the versions that the POM and its parents manage, by toManagementKey, and the BOMs that they import, in order
	managedDependencies: Map<string, ManagedDependency>
	bomImports: ManagedDependency[]
	// the parents that the repository holds, nearest first, and the first parent that it does not hold
	repositoryParentPaths: string[]
	publishedParent?: PublishedParent
	// why one of the parents is missing from the model
	unreadParentReason?: string
}

/** A text with each property resolved, and the repository line of the one property that decides it. */
export type ResolvedText = { text: string; decidedAt?: DeclarationLine }

type MergeMavenLineageOptions = {
	// the POM itself and then each parent
	pomLineage: MavenPom[]
	unreadParentReason?: string
	// the properties of a build file that win over every property of the lineage
	propertyOverrides?: ModelProperties[]
}

/**
 * Merges a POM with its parents. The nearest property and the nearest managed entry of a name win.
 */
export function mergeMavenLineage({
	pomLineage,
	unreadParentReason,
	propertyOverrides = [],
}: MergeMavenLineageOptions): MavenModel {
	// an entry overrides a parent's entry for the same artifact, a BOM import included
	const nearestEntries = new Map<string, ManagedDependency>()
	for (const mavenPom of pomLineage) {
		for (const managedDependency of mavenPom.managedDependencies) {
			nearestEntries.getOrInsertComputed(toManagementKey(managedDependency), () => ({
				...managedDependency,
				declaredAt: toDeclaredAt(mavenPom, managedDependency.line),
			}))
		}
	}

	// resolve the names of the entries in the merged model
	const mavenModel: MavenModel = {
		propertyLayers: [toProjectProperties(pomLineage[0]), ...propertyOverrides, ...pomLineage.map(toPomProperties)],
		resolvedProperties: new Map(),
		managedDependencies: new Map(),
		bomImports: [],
		repositoryParentPaths: pomLineage.slice(1).flatMap((mavenPom) => (isPublishedPom(mavenPom) ? [] : [mavenPom.path])),
		unreadParentReason,
	}
	mavenModel.publishedParent = findPublishedParent(mavenModel, pomLineage)
	for (const managedDependency of nearestEntries.values()) {
		addManagedDependency(mavenModel, managedDependency)
	}
	return mavenModel
}

// a report can cite a line of a repository POM and no line of a published one
function toDeclaredAt(mavenPom: MavenPom, line: number): DeclarationLine | undefined {
	return isPublishedPom(mavenPom) ? undefined : { filePath: mavenPom.path, line }
}

// the later of two properties with one name wins inside a POM
function toPomProperties(mavenPom: MavenPom): ModelProperties {
	return new Map(
		mavenPom.properties.map(({ name: propertyName, value: propertyValue, line }) => [
			propertyName,
			{ propertyValue, declaredAt: toDeclaredAt(mavenPom, line) },
		]),
	)
}

function addManagedDependency(mavenModel: MavenModel, managedDependency: ManagedDependency): void {
	// an entry whose name stays unknown manages nothing that a report could name
	const resolvedDependency = resolveDependency(mavenModel, managedDependency)
	if (!resolvedDependency) {
		return
	}
	if (resolvedDependency.scope === "import" && resolvedDependency.type === "pom") {
		mavenModel.bomImports.push(resolvedDependency)
		return
	}

	// two entries can get one name once their properties are resolved. the nearer entry stays
	mavenModel.managedDependencies.getOrInsert(toManagementKey(resolvedDependency), resolvedDependency)
}

/**
 * Returns the key of an artifact, type and classifier that a dependency shares with the entry that manages it.
 */
export function toManagementKey({
	type: packagingType = "jar",
	classifier = "",
	...mavenArtifact
}: MavenArtifact & Pick<MavenDependency, "type" | "classifier">): string {
	return [toMavenPackageName(mavenArtifact), packagingType, classifier].join(":")
}

/**
 * Resolves the names, the scope, the type and the classifier of a dependency. An unknown name gives undefined.
 */
export function resolveDependency<Dependency extends MavenDependency>(
	propertyModel: PropertyModel,
	dependency: Dependency,
): Dependency | undefined {
	// one property can name a whole scope, type or classifier. every other text stays as the POM writes it
	const { scope: mavenScope, type: packagingType, classifier } = dependency
	const resolveText = (writtenText?: string): string | undefined =>
		writtenText && /^\$\{[^${}]+\}$/.test(writtenText)
			? (resolveModelText(propertyModel, writtenText)?.text ?? writtenText)
			: writtenText
	const resolvedArtifact = resolveArtifact(propertyModel, dependency)
	return (
		resolvedArtifact && {
			...dependency,
			...resolvedArtifact,
			scope: resolveText(mavenScope),
			type: resolveText(packagingType),
			classifier: resolveText(classifier),
		}
	)
}

/**
 * Resolves the group and the artifact that a build file writes. A name with an unknown property gives undefined.
 */
export function resolveArtifact(propertyModel: PropertyModel, mavenArtifact: MavenArtifact): MavenArtifact | undefined {
	const groupId = resolveModelText(propertyModel, mavenArtifact.groupId)?.text
	const artifactId = resolveModelText(propertyModel, mavenArtifact.artifactId)?.text
	return groupId && artifactId ? { groupId, artifactId } : undefined
}

/**
 * Resolves each `${name}` of a text. A text with an unknown property gives undefined.
 */
export function resolveModelText(
	propertyModel: PropertyModel,
	writtenText: string,
	remainingDepth = MAX_PROPERTY_DEPTH,
): ResolvedText | undefined {
	if (writtenText.length > MAX_TEXT_LENGTH) {
		return undefined
	}

	// put the value of each property in its place. a property decides a text that holds nothing else
	let decidedAt: DeclarationLine | undefined
	let hasUnknownProperty = false
	const resolvedText = writtenText.replace(/\$\{([^${}]+)\}/g, (placeholder, propertyName: string) => {
		const resolvedProperty = resolveProperty(propertyModel, propertyName, remainingDepth)
		hasUnknownProperty ||= !resolvedProperty
		decidedAt = placeholder === writtenText.trim() ? resolvedProperty?.decidedAt : undefined
		return resolvedProperty?.text ?? ""
	})

	// a text that grew past any coordinate names nothing
	return hasUnknownProperty || resolvedText.length > MAX_TEXT_LENGTH
		? undefined
		: { text: resolvedText.trim(), decidedAt }
}

function resolveProperty(
	propertyModel: PropertyModel,
	propertyName: string,
	remainingDepth: number,
): ResolvedText | undefined {
	// resolve each property once. a property that names itself finds no value here
	const { propertyLayers, resolvedProperties } = propertyModel
	if (resolvedProperties.has(propertyName) || remainingDepth === 0) {
		return resolvedProperties.get(propertyName)
	}
	resolvedProperties.set(propertyName, undefined)

	// the property at the end of the chain decides the value
	const modelProperty = propertyLayers.find((layerProperties) => layerProperties.has(propertyName))?.get(propertyName)
	const resolvedValue =
		modelProperty && resolveModelText(propertyModel, modelProperty.propertyValue, remainingDepth - 1)
	const resolvedProperty = resolvedValue && {
		text: resolvedValue.text,
		decidedAt: resolvedValue.decidedAt ?? modelProperty.declaredAt,
	}
	resolvedProperties.set(propertyName, resolvedProperty)
	return resolvedProperty
}

// the values that Maven gives to a project's own names, under both of the prefixes that a POM can write
function toProjectProperties(mavenPom?: MavenPom): ModelProperties {
	const pomParent = mavenPom?.parent
	const projectValues = {
		groupId: mavenPom?.groupId ?? pomParent?.groupId,
		artifactId: mavenPom?.artifactId,
		version: mavenPom?.version ?? pomParent?.version,
		"parent.groupId": pomParent?.groupId,
		"parent.artifactId": pomParent?.artifactId,
		"parent.version": pomParent?.version,
	}
	return new Map(
		Object.entries(projectValues).flatMap(([valueName, propertyValue]): [string, { propertyValue: string }][] =>
			propertyValue
				? [`project.${valueName}`, `pom.${valueName}`].map((propertyName) => [propertyName, { propertyValue }])
				: [],
		),
	)
}

function findPublishedParent(mavenModel: MavenModel, pomLineage: MavenPom[]): PublishedParent | undefined {
	// the last repository POM names the first parent outside the repository
	const lastRepositoryPom = pomLineage.findLast((mavenPom) => !isPublishedPom(mavenPom))
	const pomParent = lastRepositoryPom?.parent
	if (!lastRepositoryPom || !pomParent?.version) {
		return undefined
	}

	// cite the line of the parent element
	const { groupId, artifactId } = pomParent
	const parentVersion = resolveModelText(mavenModel, pomParent.version)?.text
	const declaredAt = { filePath: lastRepositoryPom.path, line: pomParent.line }
	return parentVersion ? { groupId, artifactId, version: parentVersion, declaredAt } : undefined
}

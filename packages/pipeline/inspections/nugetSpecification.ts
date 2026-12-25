// read the .nuspec of a NuGet package version: the commit that it was built from, its release notes and its dependencies
import { XMLParser } from "fast-xml-parser"
import { z } from "zod"
import type { NugetDependencyGroup } from "./nugetDependencyGroups"
import { parseXmlDocument } from "./xmlDocument"

/** What a package version says about itself. */
export type NugetSpecification = {
	repositoryUrl?: string
	// the page of the project, which is often its repository
	projectUrl?: string
	commit?: string
	releaseNotes?: string
	// the packages that the version brings in, by the target framework that asks for them
	dependencyGroups: NugetDependencyGroup[]
}

// the elements that repeat
const LIST_ELEMENTS = new Set(["group", "dependency"])

// keep every value as the text that the document holds
const xmlParser = new XMLParser({
	parseTagValue: false,
	removeNSPrefix: true,
	ignoreAttributes: false,
	attributeNamePrefix: "",
	isArray: (tagName) => LIST_ELEMENTS.has(tagName),
})

// an element without content is an empty text, so each part counts as missing if it has another shape
const dependencyList = z.array(z.object({ id: z.string(), version: z.string().default("") })).catch([])
const dependencyGroupSchema = z
	.object({ targetFramework: z.string().optional().catch(undefined), dependency: dependencyList })
	.catch({ dependency: [] })
const nuspecSchema = z.object({
	package: z.object({
		metadata: z.object({
			repository: z.object({ url: z.string().optional(), commit: z.string().optional() }).catch({}),
			projectUrl: z.string().optional().catch(undefined),
			releaseNotes: z.string().optional().catch(undefined),
			dependencies: z
				.object({
					// an older package lists its dependencies with no target framework
					dependency: dependencyList,
					group: z.array(dependencyGroupSchema).catch([]),
				})
				.catch({ dependency: [], group: [] }),
		}),
	}),
})

/**
 * Reads the .nuspec of a package version, throwing a SyntaxError or a ZodError for a text that is none.
 */
export function parseNugetSpecification(documentText: string): NugetSpecification {
	const {
		repository: sourceRepository,
		projectUrl,
		releaseNotes,
		dependencies: writtenDependencies,
	} = nuspecSchema.parse(parseXmlDocument(xmlParser, documentText)).package.metadata
	const ungroupedDependencies = { targetFramework: undefined, dependency: writtenDependencies.dependency }
	return {
		repositoryUrl: sourceRepository.url || undefined,
		projectUrl: projectUrl || undefined,
		commit: sourceRepository.commit || undefined,
		releaseNotes: releaseNotes?.trim() || undefined,
		dependencyGroups: [ungroupedDependencies, ...writtenDependencies.group].map(
			({ targetFramework, dependency: groupDependencies }) => ({
				targetFramework,
				dependencies: groupDependencies.map(({ id: packageName, version: versionRange }) => ({
					packageName,
					versionRange,
				})),
			}),
		),
	}
}

import type { InspectionKind } from "./enums"

// the Performance inspection's finding types, a closed list
const performanceFindingTypes = [
	"nPlusOneQuery",
	"unboundedQuery",
	"synchronousIoOnHotPath",
	"unboundedFanOut",
	"unboundedModelSpend",
	"modelCallWithoutDeadline",
	"unboundedModelConcurrency",
	"longModelWorkWithoutCheckpoint",
	"uncachedRepeatedPrompt",
	"unboundedModelContext",
	"sharedWorkerPool",
	"unwatchedQueue",
	"deployInterruptsLongWork",
	"deepWatchOnGrowingData",
	"sequentialPageRequests",
] as const

// the Quality checks share one type for a module’s naming and comment evidence
const qualityFindingTypes = [
	"duplicateLogic",
	"duplicateContract",
	"duplicateValue",
	"duplicateUi",
	"duplicateSetup",
	"deadCode",
	"unusedDependency",
	"unnecessaryPassThroughLayer",
	"obsoleteCode",
	"parallelImplementations",
	"layoutDrift",
	"crossedModuleBoundary",
	"importCycle",
	"mixedResponsibilities",
	"misplacedCode",
	"fragmentedRead",
	"moduleNamingAndComments",
	"inconsistentOperation",
	"competingPatterns",
	"unsafeType",
	"brokenWrittenRule",
	"staleDocumentation",
	"missingOrStaleRootAgentGuidance",
	"missingModuleAgentGuidance",
	"conflictingAgentGuidance",
	"missingOrBrokenCommand",
	"undocumentedDomainVocabulary",
	"unclearEntryPointOrUntypedBoundary",
] as const
const qualitySubjects = [
	"duplication",
	"cleanup",
	"structure",
	"namingAndComments",
	"consistency",
	"conventions",
	"agentReadiness",
] as const

// the Security inspection's finding types, a closed list of defensive weaknesses
const securityFindingTypes = [
	"queryInjection",
	"commandInjection",
	"codeInjection",
	"crossSiteScripting",
	"missingAuthorization",
	"insecureDirectObjectReference",
	"privilegeEscalation",
	"brokenAuthentication",
	"crossSiteRequestForgery",
	"hardcodedSecret",
	"secretExposure",
	"pathTraversal",
	"serverSideRequestForgery",
	"unsafeDeserialization",
	"openRedirect",
	"unrestrictedFileUpload",
	"prototypePollution",
	"regexDenialOfService",
	"weakPasswordHashing",
	"insecureRandomness",
	"brokenCryptography",
	"disabledCertificateVerification",
	"permissiveCors",
	"insecureCookie",
	"debugExposure",
	"insecureDefault",
] as const
const securitySubjects = [
	"injection",
	"accessControl",
	"secrets",
	"inputHandling",
	"cryptography",
	"configuration",
] as const

// every inspection kind's finding types
export const inspectionFindingTypes = [
	...performanceFindingTypes,
	...qualityFindingTypes,
	...securityFindingTypes,
	"adopt",
	"replace",
	"adoptPackageFeature",
	"replacePackage",
	"reviewPackageChange",
] as const
export type InspectionFindingType = (typeof inspectionFindingTypes)[number]

// the subjects graded only when the snapshot contains an applicable operation
export const performanceControlSubjects = ["aiCalls", "capacityAndDeploys"] as const

/**
 * Checks whether a Performance subject requires a model call, worker, queue or release candidate.
 */
export function isPerformanceControlSubject(
	subject: string | undefined,
): subject is (typeof performanceControlSubjects)[number] {
	return performanceControlSubjects.some((candidate) => candidate === subject)
}

// the Performance inspection's subjects, the parts of a codebase that its report card grades
const performanceSubjects = [
	"databaseQueries",
	"hotPathIo",
	"memoryAndAllocation",
	"frontendRenderingAndBundle",
	"concurrencyAndJobs",
	...performanceControlSubjects,
] as const

// every inspection kind's subjects
export const inspectionSubjects = [
	...performanceSubjects,
	...qualitySubjects,
	"stackHealth",
	...securitySubjects,
] as const
export type InspectionSubject = (typeof inspectionSubjects)[number]

// each subject's name, as the report card shows it
export const INSPECTION_SUBJECT_NAMES: Record<InspectionSubject, string> = {
	stackHealth: "Stack health",
	databaseQueries: "Database queries",
	duplication: "Duplication",
	cleanup: "Cleanup",
	structure: "Structure",
	namingAndComments: "Naming and comments",
	consistency: "Consistency",
	conventions: "Conventions",
	agentReadiness: "Agent readiness",

	hotPathIo: "Hot-path I/O",
	memoryAndAllocation: "Memory and allocation",
	frontendRenderingAndBundle: "Frontend rendering and bundle",
	concurrencyAndJobs: "Concurrency and jobs",
	aiCalls: "AI guardrails",
	capacityAndDeploys: "Worker reliability",

	injection: "Injection",
	accessControl: "Access control",
	secrets: "Secrets in code",
	inputHandling: "Input handling",
	cryptography: "Cryptography",
	configuration: "Configuration",
}

// the subject of a stored finding that no report gave one, by its finding type
export const FINDING_TYPE_SUBJECTS: Record<InspectionFindingType, InspectionSubject> = {
	adopt: "stackHealth",
	replace: "stackHealth",
	adoptPackageFeature: "stackHealth",
	replacePackage: "stackHealth",
	reviewPackageChange: "stackHealth",
	nPlusOneQuery: "databaseQueries",
	deepWatchOnGrowingData: "frontendRenderingAndBundle",
	sequentialPageRequests: "frontendRenderingAndBundle",
	duplicateLogic: "duplication",
	duplicateContract: "duplication",
	duplicateValue: "duplication",
	duplicateUi: "duplication",
	duplicateSetup: "duplication",
	deadCode: "cleanup",
	unusedDependency: "cleanup",
	unnecessaryPassThroughLayer: "cleanup",
	obsoleteCode: "cleanup",
	parallelImplementations: "cleanup",
	layoutDrift: "structure",
	crossedModuleBoundary: "structure",
	importCycle: "structure",
	mixedResponsibilities: "structure",
	misplacedCode: "structure",
	fragmentedRead: "structure",
	moduleNamingAndComments: "namingAndComments",
	inconsistentOperation: "consistency",
	competingPatterns: "consistency",
	unsafeType: "consistency",
	brokenWrittenRule: "conventions",
	staleDocumentation: "conventions",
	missingOrStaleRootAgentGuidance: "agentReadiness",
	missingModuleAgentGuidance: "agentReadiness",
	conflictingAgentGuidance: "agentReadiness",
	missingOrBrokenCommand: "agentReadiness",
	undocumentedDomainVocabulary: "agentReadiness",
	unclearEntryPointOrUntypedBoundary: "agentReadiness",

	unboundedQuery: "databaseQueries",
	synchronousIoOnHotPath: "hotPathIo",
	unboundedFanOut: "concurrencyAndJobs",
	unboundedModelSpend: "aiCalls",
	modelCallWithoutDeadline: "aiCalls",
	unboundedModelConcurrency: "aiCalls",
	longModelWorkWithoutCheckpoint: "aiCalls",
	uncachedRepeatedPrompt: "aiCalls",
	unboundedModelContext: "aiCalls",
	sharedWorkerPool: "capacityAndDeploys",
	unwatchedQueue: "capacityAndDeploys",
	deployInterruptsLongWork: "capacityAndDeploys",

	queryInjection: "injection",
	commandInjection: "injection",
	codeInjection: "injection",
	crossSiteScripting: "injection",
	missingAuthorization: "accessControl",
	insecureDirectObjectReference: "accessControl",
	privilegeEscalation: "accessControl",
	brokenAuthentication: "accessControl",
	crossSiteRequestForgery: "accessControl",
	hardcodedSecret: "secrets",
	secretExposure: "secrets",
	pathTraversal: "inputHandling",
	serverSideRequestForgery: "inputHandling",
	unsafeDeserialization: "inputHandling",
	openRedirect: "inputHandling",
	unrestrictedFileUpload: "inputHandling",
	prototypePollution: "inputHandling",
	regexDenialOfService: "inputHandling",
	weakPasswordHashing: "cryptography",
	insecureRandomness: "cryptography",
	brokenCryptography: "cryptography",
	disabledCertificateVerification: "cryptography",
	permissiveCors: "configuration",
	insecureCookie: "configuration",
	debugExposure: "configuration",
	insecureDefault: "configuration",
}

/**
 * Returns the reported subject or the type’s default for an older Inspection Finding.
 */
export function toInspectionFindingSubject({
	subject,
	findingType,
}: {
	subject?: InspectionSubject | null
	findingType: InspectionFindingType
}): InspectionSubject {
	return subject ?? FINDING_TYPE_SUBJECTS[findingType]
}

// the Fix Prompt shapes, each an order of steps. a later inspection kind adds a shape, and no column
const fixPromptShapes = ["measureFirst", "quality", "adoptPackageFeature", "planPackageMigration", "testFirst"] as const
export type FixPromptShape = (typeof fixPromptShapes)[number]

// one Fix Prompt case of an inspection kind: the shape of its steps
type FixPromptCase = { shape: FixPromptShape }

// one inspection kind's constants. a later kind adds an entry, and no rule that names Performance's numbers changes
export type InspectionKindConstants = {
	// how many days apart its scheduled Inspections are. 28 or more is monthly, on the first scheduled weekday
	frequencyDays: number
	findingTypes: readonly InspectionFindingType[]
	subjects: readonly InspectionSubject[]
	// the finding pass's spend limit in cents, and its step limit, where null means none
	passCentLimit: number
	passStepLimit: number | null
	// the input tokens at which the finding pass compacts its context
	compactionTriggerTokens: number
	// the spend limit of the architecture read and the rechecks together, in cents
	architectureAndRecheckCentLimit: number
	// the estimate of a Topic with no succeeded Inspection: fixed cents and cents a megabyte of inspectable text
	defaultEstimateFixedCents: number
	defaultEstimateCentsPerMegabyte: number
	// the podcast episode script's share of the fixed cents at Claude Fable 5.2's prices
	defaultEstimateScriptCents: number
	// the architecture chapter's length in minutes
	architectureMinutes: { min: number; max: number }
	fixPromptCases: Record<"default", FixPromptCase>
}

// the constants of each inspection kind
export const INSPECTION_KINDS: Record<InspectionKind, InspectionKindConstants> = {
	upgrades: {
		frequencyDays: 7,
		findingTypes: ["adoptPackageFeature", "replacePackage", "reviewPackageChange"],
		subjects: ["stackHealth"],
		passCentLimit: 50000,
		passStepLimit: null,
		compactionTriggerTokens: 300000,
		architectureAndRecheckCentLimit: 1500,
		// Use stored December usage, with partial scopes projected by files and bytes.
		defaultEstimateFixedCents: 154,
		defaultEstimateCentsPerMegabyte: 0,
		defaultEstimateScriptCents: 2,
		architectureMinutes: { min: 0.25, max: 1 },
		fixPromptCases: { default: { shape: "adoptPackageFeature" } },
	},
	performance: {
		frequencyDays: 30,
		findingTypes: performanceFindingTypes,
		subjects: performanceSubjects,
		passCentLimit: 50_000,
		passStepLimit: null,
		compactionTriggerTokens: 300_000,
		// Keep an additional $5 for accuracy checks and stored fix guidance on top of the recheck allowance.
		architectureAndRecheckCentLimit: 1_500,
		// Use stored December usage, with partial scopes projected by files and bytes.
		defaultEstimateFixedCents: 1064,
		defaultEstimateCentsPerMegabyte: 5001,
		defaultEstimateScriptCents: 515,
		architectureMinutes: { min: 3, max: 5 },
		fixPromptCases: { default: { shape: "measureFirst" } },
	},
	quality: {
		frequencyDays: 30,
		findingTypes: qualityFindingTypes,
		subjects: qualitySubjects,
		passCentLimit: 50_000,
		passStepLimit: null,
		compactionTriggerTokens: 300_000,
		// Keep an additional $5 for accuracy checks and stored fix guidance on top of the recheck allowance.
		architectureAndRecheckCentLimit: 1_500,
		// Use stored December usage, with partial scopes projected by files and bytes.
		defaultEstimateFixedCents: 955,
		defaultEstimateCentsPerMegabyte: 1585,
		defaultEstimateScriptCents: 70,
		architectureMinutes: { min: 3, max: 5 },
		fixPromptCases: { default: { shape: "quality" } },
	},
	security: {
		frequencyDays: 30,
		findingTypes: securityFindingTypes,
		subjects: securitySubjects,
		passCentLimit: 50_000,
		passStepLimit: null,
		compactionTriggerTokens: 300_000,
		// Keep an additional $5 for accuracy checks and stored fix guidance on top of the recheck allowance.
		architectureAndRecheckCentLimit: 1_500,
		// Use stored December usage, with partial scopes projected by files and bytes.
		defaultEstimateFixedCents: 198,
		defaultEstimateCentsPerMegabyte: 925,
		defaultEstimateScriptCents: 9,
		architectureMinutes: { min: 3, max: 5 },
		fixPromptCases: { default: { shape: "testFirst" } },
	},
}

/** Keep an older player's label readable when a newer inspection kind arrives. */
export function toInspectionBadgeLabel(kind?: InspectionKind | "unknown" | null): string | undefined {
	return kind === "unknown" ? "Inspection" : kind ? INSPECTION_KIND_NAMES[kind] : undefined
}

export const INSPECTION_KIND_NAMES: Record<InspectionKind, string> = {
	performance: "Performance",
	quality: "Code Quality",
	upgrades: "Tech Stack",
	security: "Security",
}

// An inspection episode narrates at most this many findings.
export const INSPECTION_TOP_FINDING_COUNT = 30

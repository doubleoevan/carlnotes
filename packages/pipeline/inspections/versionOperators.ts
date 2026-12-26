// check a version against the bound that a requirement sets, by the order of the two

/** Whether a version fits a bound, by the difference between the version and the bound. */
export const OPERATOR_CHECKS = {
	"=": (versionDifference: number) => versionDifference === 0,
	"!=": (versionDifference: number) => versionDifference !== 0,
	"<": (versionDifference: number) => versionDifference < 0,
	"<=": (versionDifference: number) => versionDifference <= 0,
	">": (versionDifference: number) => versionDifference > 0,
	">=": (versionDifference: number) => versionDifference >= 0,
}

/** An operator that compares a version with a bound. */
export type VersionOperator = keyof typeof OPERATOR_CHECKS

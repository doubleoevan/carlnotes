// shared by the scaled snapshot tests
/**
 * Lists the calls that the source reader resolved in one file, each as its name and the file that the call resolves to.
 */
export function toResolvedCalls(
	sourceFiles: { path: string; calls: { name: string; path: string }[] }[],
	filePath: string,
): string[] {
	const sourceFile = sourceFiles.find((scaledFile) => scaledFile.path === filePath)
	return (sourceFile?.calls ?? []).map((fileCall) => `${fileCall.name} in ${fileCall.path}`)
}

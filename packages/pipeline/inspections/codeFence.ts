/**
 * Returns an answer without the code fence that opens and closes all of it. Text before, after or between fences stays
 * in the answer, so that JSON.parse still refuses it.
 */
export function withoutCodeFence(answer: string): string {
	return /^(`{3,})\w*([\s\S]*)\1$/.exec(answer.trim())?.[2] ?? answer
}

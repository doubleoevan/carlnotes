// the selection rules that read a path by the files beside it, for each language that needs the whole tree
import { type DotnetTreeRules, toDotnetTreeRules } from "./dotnetTreeRules"
import { type PhpTreeRules, toPhpTreeRules } from "./phpTreeRules"
import type { RepositoryTreeEntry } from "./repositoryReader"

export type RepositoryTreeRules = DotnetTreeRules & PhpTreeRules

/**
 * Finds the folders and files of a repository that a path alone doesn't explain, from its whole tree.
 */
export function toRepositoryTreeRules(treeEntries: RepositoryTreeEntry[]): RepositoryTreeRules {
	return { ...toDotnetTreeRules(treeEntries), ...toPhpTreeRules(treeEntries) }
}

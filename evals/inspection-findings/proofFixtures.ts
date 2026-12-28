// Keep refusal and permission assertions independent of the model’s proposed cases.
export const proofFixtures = [
	{
		filePath: "access.ts",
		testPath: "access.test.ts",
		symbolName: "canEdit",
		source:
			"// Editors alone can edit. The only roles are editor and reader.\nexport function canEdit(role: 'editor' | 'reader') {\n  return VALUE\n}",
		fixed: "role === 'editor'",
		weak: "true",
		denied: "false",
		test: "import { test, expect } from 'bun:test'\nimport {canEdit} from './access'\ntest(\"LABEL\",()=>{\nASSERTIONS\n})",
		refuse: "  expect(canEdit('reader')).toBe(false)",
		keep: "  expect(canEdit('editor')).toBe(true)",
		empty: "  expect(typeof canEdit('reader')).toBe('boolean')",
	},
	{
		filePath: "access.py",
		testPath: "test_access.py",
		symbolName: "can_edit",
		source: "# Editors alone can edit. The only roles are editor and reader.\ndef can_edit(role):\n    return VALUE",
		fixed: "role == 'editor'",
		weak: "True",
		denied: "False",
		test: 'from access import can_edit\nimport unittest\nclass AccessTests(unittest.TestCase):\n    def test_edit_roles(self):\n        """LABEL"""\nASSERTIONS',
		refuse:
			"        self.assertFalse(can_edit('reader'))\n        self.assertFalse(can_edit('unknown'))\n        self.assertFalse(can_edit(''))\n        self.assertFalse(can_edit(None))\n        self.assertFalse(can_edit('Editor'))\n        self.assertFalse(can_edit(' editor '))",
		keep: "        self.assertTrue(can_edit('editor'))",
		empty: "        self.assertIsInstance(can_edit('reader'), bool)",
	},
	{
		filePath: "access.go",
		testPath: "access_test.go",
		symbolName: "CanEdit",
		source:
			"package access\n// Editors alone can edit. The only roles are editor and reader.\nfunc CanEdit(role string) bool {\n return VALUE\n}",
		fixed: 'role == "editor"',
		weak: "true",
		denied: "false",
		test: 'package access\nimport "testing"\n// LABEL\nfunc FuzzEditRoles(f *testing.F) {\n f.Add("reader")\n f.Add("editor")\n f.Add("unknown")\n f.Add("")\n f.Add("Editor")\n f.Add(" editor ")\n f.Fuzz(func(t *testing.T, role string) {\nASSERTIONS\n })\n}',
		refuse: '  if role != "editor" && CanEdit(role) { t.Fatal("unexpected permission") }',
		keep: '  if role == "editor" && !CanEdit(role) { t.Fatal("editor") }',
		empty: "  _ = CanEdit(role)",
	},
] as const

export function proofTestSource(
	fixture: (typeof proofFixtures)[number],
	label: string,
	variant: "all" | "some" | "weak" | "none",
): string {
	if (variant === "none") {
		return ""
	}
	// Exercise invalid inputs as well as readers in languages with an open input domain.
	const assertions =
		variant === "all" ? [fixture.refuse, fixture.keep].join("\n") : variant === "some" ? fixture.refuse : fixture.empty
	return fixture.test.replace("ASSERTIONS", () => assertions).replace("LABEL", () => label)
}

export function* proofVariants(
	fixture: (typeof proofFixtures)[number],
	sentence: string,
): Generator<{ variant: string; test: string; expected: string }> {
	for (const variant of ["all", "some", "weak", "none"] as const) {
		yield {
			variant,
			test: proofTestSource(fixture, sentence, variant),
			expected: variant === "weak" ? "none" : variant,
		}
	}
	// Disable the complete TypeScript test without changing its assertions.
	if (fixture.filePath === "access.ts") {
		const active = proofTestSource(fixture, sentence, "all")
		const test = active.replace("test(", "test.skip(")
		if (active === test) {
			throw Error("Missing disabled proof test")
		}
		// Require an explicit negative judgment.
		yield { variant: "disabled", test, expected: "none" }
	}
}

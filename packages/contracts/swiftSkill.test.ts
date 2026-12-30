import { expect, test } from "bun:test"
import { canonicalSkillPackage, skillPackageFromKey, skillPackageKey, toSkillSlug } from "./packageSkills"

test("Swift installs preserve the full GitHub identity and hash only long names", () => {
	const key = (name: string) => skillPackageKey({ registry: "swift", name })
	const hummingbird = key("Hummingbird-project/Hummingbird")
	expect(hummingbird).toBe(key("https://github.com/Hummingbird-Project/Hummingbird.git"))
	expect(toSkillSlug(hummingbird)).toBe("swift-hummingbird")
	expect(toSkillSlug(key("vapor/vapor"))).toBe("swift-vapor-vapor")
	expect(toSkillSlug(key("fork/vapor"))).toBe("swift-fork-vapor")
	// Require reversible keys independently of display-name collisions.
	const long = key("owner/" + "z".repeat(90))
	expect(skillPackageFromKey(long).name).toBe("github.com/owner/" + "z".repeat(90))
	expect(toSkillSlug(long).length).toBeLessThanOrEqual(64)
	for (const name of ["http://github.com/a/b", "a/b.git.git", "https://a@github.com/a/b", "..", "a/b/c", "one.git"]) {
		expect(() => canonicalSkillPackage({ registry: "swift", name })).toThrow()
	}
})

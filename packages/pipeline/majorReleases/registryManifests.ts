// the languages of each registry whose most starred public repositories are read, and the paths of their manifests
// a new registry needs one new entry
import type { SkillRegistry } from "@carlnotes/contracts/packageSkills"
import {
	listCargoDependencies,
	listComposerDependencies,
	listGemfileDependencies,
	listGoDependencies,
	listGradleCatalogDependencies,
	listGradleDependencies,
	listNpmDependencies,
	listNugetDependencies,
	listPomDependencies,
	listPyprojectDependencies,
	listRequirementsFileDependencies,
	listSwiftDependencies,
} from "./manifestPackageNames"

type RegistryManifests = {
	// how many repositories of each language are read. a search returns at most 1,000
	repositoryCountByLanguage: Record<string, number>
	// the function that lists the packages of each manifest, by the manifest's path
	listDependenciesByPath: Record<string, (manifestText: string) => string[]>
}

/** The languages and manifests of each registry. */
export const REGISTRY_MANIFESTS: Record<SkillRegistry, RegistryManifests> = {
	npm: {
		repositoryCountByLanguage: { JavaScript: 500, TypeScript: 500, Vue: 250, Svelte: 100 },
		listDependenciesByPath: { "package.json": listNpmDependencies },
	},
	pypi: {
		repositoryCountByLanguage: { Python: 500 },
		listDependenciesByPath: {
			"pyproject.toml": listPyprojectDependencies,
			"requirements.txt": listRequirementsFileDependencies,
			"setup.cfg": listRequirementsFileDependencies,
		},
	},
	go: { repositoryCountByLanguage: { Go: 500 }, listDependenciesByPath: { "go.mod": listGoDependencies } },
	cargo: { repositoryCountByLanguage: { Rust: 500 }, listDependenciesByPath: { "Cargo.toml": listCargoDependencies } },
	maven: {
		repositoryCountByLanguage: { Java: 500, Kotlin: 500 },
		listDependenciesByPath: {
			"pom.xml": listPomDependencies,
			"build.gradle": listGradleDependencies,
			"build.gradle.kts": listGradleDependencies,
			"gradle/libs.versions.toml": listGradleCatalogDependencies,
		},
	},
	nuget: {
		repositoryCountByLanguage: { "C#": 500 },
		listDependenciesByPath: {
			"Directory.Packages.props": listNugetDependencies,
			"Directory.Build.props": listNugetDependencies,
			"src/Directory.Packages.props": listNugetDependencies,
		},
	},
	composer: {
		repositoryCountByLanguage: { PHP: 500 },
		listDependenciesByPath: { "composer.json": listComposerDependencies },
	},
	rubygems: { repositoryCountByLanguage: { Ruby: 400 }, listDependenciesByPath: { Gemfile: listGemfileDependencies } },
	// few Swift repositories have a Package.swift at their root, so read as many as a search returns
	swift: {
		repositoryCountByLanguage: { Swift: 1000 },
		listDependenciesByPath: { "Package.swift": listSwiftDependencies },
	},
}

// check what the .nuspec of a NuGet package version says about it, for the forms that public packages have
import { expect, test } from "bun:test"
import { ZodError } from "zod"
import { parseNugetSpecification } from "./nugetSpecification"

test("a version names its commit, its notes and the packages of each target framework", () => {
	const nugetSpecification = parseNugetSpecification(
		toSpecificationText(`
			<projectUrl>https://dapper.example/</projectUrl>
			<releaseNotes>
				Queries &amp; commands can be cancelled.
			</releaseNotes>
			<repository type="git" url="https://github.com/DapperLib/Dapper" commit="bd4f75b512de" />
			<dependencies>
				<group targetFramework=".NETFramework4.6.1">
					<dependency id="Microsoft.Bcl.AsyncInterfaces" version="9.0.1" exclude="Build,Analyzers" />
				</group>
				<group targetFramework=".NETFramework8.0" />
				<group targetFramework=".NETStandard2.0">
					<dependency id="Microsoft.Bcl.AsyncInterfaces" version="9.0.1" />
					<dependency id="System.Reflection.Emit.Lightweight" version="4.7.0" />
				</group>
			</dependencies>`),
	)
	expect(nugetSpecification).toEqual({
		repositoryUrl: "https://github.com/DapperLib/Dapper",
		projectUrl: "https://dapper.example/",
		commit: "bd4f75b512de",
		releaseNotes: "Queries & commands can be cancelled.",
		dependencyGroups: [
			{ dependencies: [] },
			{
				targetFramework: ".NETFramework4.6.1",
				dependencies: [{ packageName: "Microsoft.Bcl.AsyncInterfaces", versionRange: "9.0.1" }],
			},
			{ targetFramework: ".NETFramework8.0", dependencies: [] },
			{
				targetFramework: ".NETStandard2.0",
				dependencies: [
					{ packageName: "Microsoft.Bcl.AsyncInterfaces", versionRange: "9.0.1" },
					{ packageName: "System.Reflection.Emit.Lightweight", versionRange: "4.7.0" },
				],
			},
		],
	})
})

test("an older package lists its dependencies with no target framework, and one can name no version", () => {
	const { dependencyGroups } = parseNugetSpecification(
		toSpecificationText(
			'<dependencies><dependency id="log4net" /><dependency id="Castle" version="3" /></dependencies>',
		),
	)
	expect(dependencyGroups).toEqual([
		{
			dependencies: [
				{ packageName: "log4net", versionRange: "" },
				{ packageName: "Castle", versionRange: "3" },
			],
		},
	])
})

test("an empty element says nothing", () => {
	const nugetSpecification = parseNugetSpecification(
		toSpecificationText('<projectUrl /><releaseNotes></releaseNotes><repository url="" commit="" /><dependencies />'),
	)
	expect(nugetSpecification).toEqual({ dependencyGroups: [{ dependencies: [] }] })
})

test("release notes can be in a CDATA section", () => {
	const { releaseNotes } = parseNugetSpecification(
		toSpecificationText("<releaseNotes><![CDATA[\n- `Kettle<T>` is faster\n]]></releaseNotes>"),
	)
	expect(releaseNotes).toBe("- `Kettle<T>` is faster")
})

test("a prefix of the document's namespace changes nothing", () => {
	const nugetSpecification = parseNugetSpecification(
		"<n:package xmlns:n='urn:nuspec'><n:metadata><n:projectUrl>https://acme.example</n:projectUrl></n:metadata></n:package>",
	)
	expect(nugetSpecification.projectUrl).toBe("https://acme.example")
})

test("a text that is no .nuspec is refused", () => {
	expect(() => parseNugetSpecification("<Error><Code>BlobNotFound</Code></Error>")).toThrow(ZodError)
	expect(() => parseNugetSpecification("<package><metadata>")).toThrow(SyntaxError)
	expect(() => parseNugetSpecification(`<!DOCTYPE package>${toSpecificationText("")}`)).toThrow(SyntaxError)
})

function toSpecificationText(metadataText: string): string {
	return `<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
	<metadata><id>Acme.Kettle</id><version>1.0.0</version>${metadataText}</metadata></package>`
}

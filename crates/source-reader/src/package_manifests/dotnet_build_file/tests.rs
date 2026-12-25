//! Tests what the reader of .NET build files finds.

use super::*;
use crate::read_result::build_files::dotnet_build_file_rows::{DotnetPackage, DotnetSourceItems, DotnetUsing};

/// Reads a build file that has a known root element.
fn read_file(xml_text: &str) -> DotnetBuildFile {
    read_dotnet_build_file("src/Shop.csproj", xml_text, &mut ReadBudget::new(100_000)).unwrap()
}

/// Writes the condition of a row in brackets.
fn to_condition_text(condition_text: Option<&String>) -> String {
    condition_text.map_or_else(String::new, |condition_text| format!(" [{condition_text}]"))
}

/// Writes each package item as one line with its line number.
fn list_packages(build_file: &DotnetBuildFile) -> Vec<String> {
    let to_line = |dotnet_package: &DotnetPackage| {
        // write the parts that an item leaves out as nothing
        let package_fields = [
            ("", &dotnet_package.version),
            ("override ", &dotnet_package.version_override),
            ("private ", &dotnet_package.private_assets),
        ];
        let written_fields = package_fields.iter().filter_map(|(field_name, field_value)| {
            field_value
                .as_ref()
                .map(|field_value| format!(" {field_name}{field_value}"))
        });
        format!(
            "{} {:?} {:?} {}{}{}",
            dotnet_package.line,
            dotnet_package.item_kind,
            dotnet_package.action,
            dotnet_package.package_name,
            written_fields.collect::<String>(),
            to_condition_text(dotnet_package.condition.as_ref())
        )
    };
    build_file.packages.iter().map(to_line).collect()
}

/// Writes each property as one line with its line number.
fn list_properties(build_file: &DotnetBuildFile) -> Vec<String> {
    let to_line = |dotnet_property: &DotnetProperty| {
        let condition_text = to_condition_text(dotnet_property.condition.as_ref());
        format!(
            "{} {}={}{condition_text}",
            dotnet_property.line, dotnet_property.name, dotnet_property.value
        )
    };
    build_file.properties.iter().map(to_line).collect()
}

#[test]
fn reads_each_form_of_a_package_item() {
    let build_file = read_file(
        r#"<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFrameworks>net10.0;net48</TargetFrameworks>
    <SerilogVersion Condition="'$(SerilogVersion)' == ''">4.3.0</SerilogVersion>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Serilog" Version="$(SerilogVersion)" />
    <PackageReference Include="Dapper"><Version> [2.1.0, 3) </Version></PackageReference>
    <PackageReference Include="Hangfire" />
    <packageReference Include="Polly" versionOverride="8.6.0" privateassets="all"/>
    <PackageReference Include="One; Two;"
                      version="1.0.0">
      <privateAssets>all</privateAssets>
    </PackageReference>
    <PackageReference Update="Dapper" Version="2.1.66" />
    <PackageReference Remove="Hangfire" />
  </ItemGroup>
  <ItemGroup Condition="'$(TargetFramework)' == 'net48'">
    <PackageReference Include="System.Net.Http" Version="4.3.4" />
  </ItemGroup>
  <Choose>
    <When Condition="'$(UseLocal)' == 'true'"><ItemGroup><PackageReference Include="Local" Version="1" /></ItemGroup></When>
    <Otherwise><ItemGroup><PackageReference Include="Remote" Version="$([MSBuild]::Add(1, 2)).0" /></ItemGroup></Otherwise>
  </Choose>
  <Target Name="Pack"><ItemGroup><PackageReference Include="Late" Version="1" /></ItemGroup></Target>
  <ItemDefinitionGroup><PackageReference><PrivateAssets>all</PrivateAssets></PackageReference></ItemDefinitionGroup>
</Project>
"#,
    );
    assert_eq!(build_file.sdk.as_deref(), Some("Microsoft.NET.Sdk.Web"));
    assert_eq!(
        list_properties(&build_file),
        [
            "3 TargetFrameworks=net10.0;net48",
            "4 SerilogVersion=4.3.0 ['$(SerilogVersion)' == '']",
        ]
    );
    assert_eq!(
        list_packages(&build_file),
        [
            "7 PackageReference Include Serilog $(SerilogVersion)",
            "8 PackageReference Include Dapper [2.1.0, 3)",
            "9 PackageReference Include Hangfire",
            "10 PackageReference Include Polly override 8.6.0 private all",
            "11 PackageReference Include One 1.0.0 private all",
            "11 PackageReference Include Two 1.0.0 private all",
            "15 PackageReference Update Dapper 2.1.66",
            "16 PackageReference Remove Hangfire",
            "19 PackageReference Include System.Net.Http 4.3.4 ['$(TargetFramework)' == 'net48']",
            "22 PackageReference Include Local 1 ['$(UseLocal)' == 'true']",
            "23 PackageReference Include Remote $([MSBuild]::Add(1, 2)).0 []",
        ]
    );
}

#[test]
fn reads_the_central_versions_and_the_packages_of_every_project() {
    let build_file = read_file(
        "\u{feff}<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<Project>\n  <PropertyGroup>\n    \
         <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n  <ItemGroup>\n    \
         <PackageVersion Include=\"Serilog\" Version=\"4.3.0\" />\n    \
         <PackageVersion Update=\"Serilog\" Version=\"4.2.0\" Condition=\"'$(TargetFramework)' == 'net8.0'\" />\n    \
         <GlobalPackageReference Include=\"Nerdbank.GitVersioning\" Version=\"3.7.0\" />\n  </ItemGroup>\n</Project>",
    );
    assert_eq!(list_properties(&build_file), ["4 ManagePackageVersionsCentrally=true"]);
    assert_eq!(
        list_packages(&build_file),
        [
            "7 PackageVersion Include Serilog 4.3.0",
            "8 PackageVersion Update Serilog 4.2.0 ['$(TargetFramework)' == 'net8.0']",
            "9 GlobalPackageReference Include Nerdbank.GitVersioning 3.7.0",
        ]
    );
}

#[test]
fn reads_the_exact_versions_of_a_packages_config() {
    let build_file = read_file(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<packages>\n  \
         <package id=\"Newtonsoft.Json\" version=\"13.0.3\" targetFramework=\"net48\" />\n  \
         <package id=\"StyleCop\" version=\"1.0.0\" developmentDependency=\"true\" />\n  <package version=\"1\" />\n</packages>",
    );
    assert_eq!(
        list_packages(&build_file),
        [
            "3 PackageReference Include Newtonsoft.Json [13.0.3]",
            "4 PackageReference Include StyleCop [1.0.0] private all",
        ]
    );
}

#[test]
fn reads_what_says_which_sources_and_names_a_project_has() {
    let build_file = read_file(
        r#"<Project>
  <Sdk Name="Microsoft.NET.Sdk.Worker" />
  <Import Project="Sdk.props" Sdk="Microsoft.NET.Sdk" />
  <Import Project="..\common.props" />
  <ImportGroup><Import Project="..\Shared\Shared.projitems" Label="Shared" /></ImportGroup>
  <ItemGroup>
    <ProjectReference Include="..\Core\Core.csproj;..\Data\Data.csproj" />
    <Compile Include="..\Shared\*.cs" Link="Shared\%(Filename).cs" />
    <Compile Remove="Old\**" />
    <Using Include="Acme.Shared" />
    <Using Include="System.Math" Static="true" />
    <Using Include="Acme.Visit" Alias="Visit" />
    <Using Remove="System.IO" />
    <None Include="readme.md"><Version>1</Version></None>
  </ItemGroup>
</Project>"#,
    );
    let to_using = |full_name: &str| DotnetUsing {
        full_name: full_name.to_owned(),
        ..DotnetUsing::default()
    };
    assert_eq!(build_file.sdk.as_deref(), Some("Microsoft.NET.Sdk.Worker"));
    assert_eq!(
        build_file.source_items,
        DotnetSourceItems {
            imports: vec![
                DotnetImport {
                    path: "..\\common.props".to_owned(),
                    property_count: 0,
                    line: 4
                },
                DotnetImport {
                    path: "..\\Shared\\Shared.projitems".to_owned(),
                    property_count: 0,
                    line: 5
                },
            ],
            project_references: vec!["..\\Core\\Core.csproj".to_owned(), "..\\Data\\Data.csproj".to_owned()],
            compiled_sources: vec!["..\\Shared\\*.cs".to_owned()],
            usings: vec![
                to_using("Acme.Shared"),
                DotnetUsing {
                    is_static: true,
                    ..to_using("System.Math")
                },
                DotnetUsing {
                    alias: Some("Visit".to_owned()),
                    ..to_using("Acme.Visit")
                },
                DotnetUsing {
                    is_removed: true,
                    ..to_using("System.IO")
                },
            ],
        }
    );
}

#[test]
fn joins_the_conditions_around_a_row() {
    let long_condition = format!("'$(Mode)' == '{}'", "a".repeat(MAXIMUM_VALUE_BYTES));
    let build_file = read_file(&format!(
        r#"<Project>
  <ItemGroup Condition=" '$(TargetFramework)' == 'net8.0' ">
    <PackageReference Include="One" Version="1" Condition="'$(Mode)' == '&quot;a&quot;'" />
    <PackageReference Include="Two" Version="2" Condition="" />
    <PackageReference Include="Three"><Version Condition="'$(Mode)' == 'b'">3</Version></PackageReference>
    <PackageReference Include="Four" Version="4" Condition="{long_condition}" />
  </ItemGroup>
  <PropertyGroup Condition="{long_condition}"><Five Condition="'$(Five)' == ''">5</Five></PropertyGroup>
  <PropertyGroup><Six>6</Six></PropertyGroup>
</Project>"#
    ));
    assert_eq!(
        list_packages(&build_file),
        [
            "3 PackageReference Include One 1 [('$(TargetFramework)' == 'net8.0') And ('$(Mode)' == '\"a\"')]",
            "4 PackageReference Include Two 2 ['$(TargetFramework)' == 'net8.0']",
            "5 PackageReference Include Three  ['$(TargetFramework)' == 'net8.0']",
            "6 PackageReference Include Four 4 []",
        ]
    );
    assert_eq!(list_properties(&build_file), ["8 Five=5 []", "9 Six=6"]);
}

#[test]
fn returns_nothing_for_another_root_element() {
    for other_text in [
        "<configuration><package id=\"A\" version=\"1\" /></configuration>",
        "",
        "plain text",
        "<",
    ] {
        assert!(
            read_dotnet_build_file("web.config", other_text, &mut ReadBudget::new(100)).is_none(),
            "{other_text}"
        );
    }
}

#[test]
fn never_expands_an_entity_that_the_file_declares() {
    let build_file = read_file(
        "<!DOCTYPE Project [\n<!ENTITY one \"1111\">\n<!ENTITY many \"&one;&one;&one;\">\n\
         <!ENTITY secret SYSTEM \"file:///etc/passwd\">\n]>\n<Project>\n<PropertyGroup>\n<First>&many;</First>\n\
         <Second>&secret; &amp; &#65;</Second>\n</PropertyGroup>\n<ItemGroup>\n\
         <PackageReference Include=\"&secret;\" Version=\"1\" />\n<PackageReference Include=\"Dapper\" Version=\"&many;\" />\n\
         </ItemGroup>\n</Project>",
    );
    assert_eq!(
        list_properties(&build_file),
        ["8 First=&many;", "9 Second=&secret; & A"]
    );
    assert_eq!(list_packages(&build_file), ["13 PackageReference Include Dapper"]);
}

#[test]
fn keeps_the_rows_before_broken_xml() {
    let build_file = read_file(
        "<Project>\n<ItemGroup>\n<PackageReference Include=\"Dapper\" Version=\"2.1.0\" />\n<PackageReference Include=\"Late\" </ItemGroup>",
    );
    assert_eq!(list_packages(&build_file), ["3 PackageReference Include Dapper 2.1.0"]);
    assert_eq!(build_file.first_unread_line, Some(4));
}

#[test]
fn names_the_line_at_which_the_rows_end_too_early() {
    let package_text = "<PackageReference Include=\"Dapper\" />";
    for (xml_text, first_unread_line) in [
        (format!("<Project>\n<ItemGroup>\n{package_text}\n"), Some(4)),
        (
            format!("<Project>\n<ItemGroup>\n{package_text}\n</PropertyGroup>\n</Project>"),
            Some(4),
        ),
        (
            format!("<Project>\n<ItemGroup>\n{package_text}\n</ItemGroup>\n</Project>\n"),
            None,
        ),
        ("<Project />".to_owned(), None),
        ("<Project>\n</Project>\n</Late>".to_owned(), None),
    ] {
        assert_eq!(read_file(&xml_text).first_unread_line, first_unread_line, "{xml_text}");
    }
}

#[test]
fn stops_at_hostile_nesting_and_at_the_row_limit() {
    // nest elements far deeper than a thread's stack could follow by recursion
    let package_text = "<ItemGroup><PackageReference Include=\"Dapper\" /></ItemGroup>";
    let nested_text = format!("{}{}", "<deep>".repeat(100_000), "</deep>".repeat(100_000));
    let nested_file = read_file(&format!("<Project>{package_text}{nested_text}{package_text}</Project>"));
    assert_eq!(nested_file.packages.len(), 1);

    // stop at the limit of the packages, for many items and for items with many names
    let many_items = "<PackageReference Include=\"A\" />".repeat(MAXIMUM_ROWS + 10);
    let many_names = format!("<PackageReference Include=\"{}\" />", "A;".repeat(500)).repeat(20);
    for item_text in [many_items, many_names] {
        let long_file = read_file(&format!("<Project><ItemGroup>{item_text}</ItemGroup></Project>"));
        assert_eq!(long_file.packages.len(), MAXIMUM_ROWS);
        assert_eq!(long_file.first_unread_line, Some(1));
    }

    // repeat a long version in few of the rows
    let long_text = "1".repeat(MAXIMUM_VALUE_BYTES);
    let package_names = "A;".repeat(500);
    let repeating_file = read_file(&format!(
        "<Project><ItemGroup><PackageReference Include=\"{package_names}\" Version=\"{long_text}\" /></ItemGroup></Project>"
    ));
    assert!(repeating_file.packages.len() < 30, "{}", repeating_file.packages.len());
    assert_eq!(repeating_file.first_unread_line, Some(1));

    // keep every row below a long condition, and the condition in few of them
    let repeating_file = read_file(&format!(
        "<Project><ItemGroup Condition=\"{long_text}\"><PackageReference Include=\"{package_names}\" /></ItemGroup></Project>"
    ));
    // count the rows whose condition is known
    let known_conditions = repeating_file
        .packages
        .iter()
        .filter(|dotnet_package| dotnet_package.condition.as_ref() == Some(&long_text));
    assert_eq!(repeating_file.packages.len(), 500);
    assert!(known_conditions.count() < 30);

    // drop a value that is too long
    let long_text = "a".repeat(MAXIMUM_VALUE_BYTES + 1);
    let long_value = read_file(&format!(
        "<Project><PropertyGroup><Notes>{long_text}</Notes><Version>1</Version></PropertyGroup></Project>"
    ));
    assert_eq!(list_properties(&long_value), ["1 Version=1"]);
}

#[test]
fn stops_once_the_build_files_of_the_snapshot_are_full() {
    let project_text = r#"<Project>
  <PropertyGroup><A>1</A><B>2</B></PropertyGroup>
  <Import Project="shared.props" />
  <ItemGroup>
    <ProjectReference Include="../Core/Core.csproj;../Clock/Clock.csproj" />
    <Using Include="Shop.Core;Shop.Clock" />
    <PackageReference Include="Dapper;Polly" />
  </ItemGroup>
</Project>
"#;

    // count every kind of row in the order of the file. a budget of ten steps holds nine rows
    for (step_count, row_counts, first_unread_line) in [
        (10, [2, 1, 2, 2, 2], None),
        (9, [2, 1, 2, 2, 1], Some(7)),
        (7, [2, 1, 2, 1, 0], Some(7)),
        (5, [2, 1, 1, 0, 0], Some(7)),
        (3, [2, 0, 0, 0, 0], Some(3)),
        (2, [1, 0, 0, 0, 0], Some(2)),
    ] {
        let mut row_budget = ReadBudget::new(step_count);
        let build_file = read_dotnet_build_file("src/Shop.csproj", project_text, &mut row_budget).unwrap();
        let source_items = &build_file.source_items;
        let read_counts = [
            build_file.properties.len(),
            source_items.imports.len(),
            source_items.project_references.len(),
            source_items.usings.len(),
            build_file.packages.len(),
        ];
        assert_eq!(read_counts, row_counts, "{step_count}");
        assert_eq!(build_file.first_unread_line, first_unread_line, "{step_count}");
    }

    // a packages.config takes from the same budget, and a long text counts as several rows
    let long_name = "A".repeat(200);
    let packages_text = format!("<packages>\n<package id=\"{long_name}\" />\n<package id=\"B\" />\n</packages>\n");
    let mut row_budget = ReadBudget::new(5);
    let packages_file = read_dotnet_build_file("packages.config", &packages_text, &mut row_budget).unwrap();
    assert_eq!(packages_file.packages.len(), 1);
    assert_eq!(packages_file.first_unread_line, Some(3));
}

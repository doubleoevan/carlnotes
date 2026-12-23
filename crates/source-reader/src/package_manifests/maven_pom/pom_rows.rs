//! Reads the project's own fields, the parent, the dependencies, the relocation and the properties of a POM from its
//! closing elements.

use std::mem;

use crate::package_manifests::maven_pom::{
    DEPENDENCY_PATH, MANAGED_DEPENDENCY_PATH, PARENT_PATH, PROPERTIES_PATH, PomReader, RELOCATION_PATH,
};
use crate::read_result::build_files::BuildConstant;
use crate::read_result::build_files::maven_pom_rows::{MavenDependency, MavenRelocation, MavenSourceRepository};

impl PomReader<'_> {
    /// Reads the element that is closing as a field of the project or as a complete row.
    pub(super) fn read_element(&mut self, element_text: String) {
        match self.element_path.as_str() {
            "/project/groupId" => self.maven_pom.group_id = to_written(element_text),
            "/project/artifactId" => self.maven_pom.artifact_id = to_written(element_text),
            "/project/version" => self.maven_pom.version = to_written(element_text),
            "/project/packaging" => self.maven_pom.packaging = to_written(element_text),
            "/project/modules/module" => self.maven_pom.modules.extend(to_written(element_text)),
            "/project/scm/url" => self.source_repository_mut().url = to_written(element_text),
            "/project/scm/connection" => self.source_repository_mut().connection = to_written(element_text),
            "/project/scm/tag" => self.source_repository_mut().tag = to_written(element_text),
            PARENT_PATH | DEPENDENCY_PATH | MANAGED_DEPENDENCY_PATH => self.add_row(),
            _ => self.read_row_field(element_text),
        }
    }

    /// Returns the project's source repository and adds one with no field if the project has none.
    fn source_repository_mut(&mut self) -> &mut MavenSourceRepository {
        self.maven_pom.source_repository.get_or_insert_default()
    }

    /// Adds the parent or the dependency that is closing. A row with no group or no artifact is dropped.
    fn add_row(&mut self) {
        // take the parent
        if self.element_path == PARENT_PATH {
            let maven_parent = mem::take(&mut self.open_parent);
            let has_coordinate = !maven_parent.group_id.is_empty() && !maven_parent.artifact_id.is_empty();
            self.maven_pom.parent = has_coordinate.then_some(maven_parent);
            return;
        }

        // take the dependency
        let maven_dependency = mem::take(&mut self.open_dependency);
        if maven_dependency.group_id.is_empty() || maven_dependency.artifact_id.is_empty() {
            return;
        }

        // add the dependency to the project or to its dependency management
        if self.element_path == DEPENDENCY_PATH {
            self.maven_pom.dependencies.push(maven_dependency);
        } else {
            self.maven_pom.managed_dependencies.push(maven_dependency);
        }
    }

    /// Reads a property or a field of the parent, of a dependency or of the relocation.
    fn read_row_field(&mut self, element_text: String) {
        // split the path into the row and the field
        let Some((row_path, field_name)) = self.element_path.rsplit_once('/') else {
            return;
        };
        match (row_path, field_name) {
            (PARENT_PATH, "groupId") => self.open_parent.group_id = element_text,
            (PARENT_PATH, "artifactId") => self.open_parent.artifact_id = element_text,
            (PARENT_PATH, "version") => self.open_parent.version = to_written(element_text),
            // keep an empty path. an empty path says that the parent is no file of the repository
            (PARENT_PATH, "relativePath") => self.open_parent.relative_path = Some(element_text),
            (DEPENDENCY_PATH | MANAGED_DEPENDENCY_PATH, _) => {
                set_dependency_field(&mut self.open_dependency, field_name, element_text);
            }
            (RELOCATION_PATH, "groupId" | "artifactId" | "version") => {
                let maven_relocation = self.maven_pom.relocation.get_or_insert_default();
                set_relocation_field(maven_relocation, field_name, element_text);
            }
            (PROPERTIES_PATH, _) => self.maven_pom.properties.push(BuildConstant {
                name: field_name.to_owned(),
                value: element_text,
                line: self.element_line,
            }),
            _ => {}
        }
    }
}

/// Sets one field of a dependency.
fn set_dependency_field(maven_dependency: &mut MavenDependency, field_name: &str, element_text: String) {
    match field_name {
        "groupId" => maven_dependency.group_id = element_text,
        "artifactId" => maven_dependency.artifact_id = element_text,
        "version" => maven_dependency.version = to_written(element_text),
        "scope" => maven_dependency.scope = to_written(element_text),
        "type" => maven_dependency.dependency_type = to_written(element_text),
        "classifier" => maven_dependency.classifier = to_written(element_text),
        "optional" => maven_dependency.is_optional = element_text.eq_ignore_ascii_case("true"),
        _ => {}
    }
}

/// Sets the group, the artifact or the version of the relocation.
fn set_relocation_field(maven_relocation: &mut MavenRelocation, field_name: &str, element_text: String) {
    match field_name {
        "groupId" => maven_relocation.group_id = to_written(element_text),
        "artifactId" => maven_relocation.artifact_id = to_written(element_text),
        _ => maven_relocation.version = to_written(element_text),
    }
}

/// Returns a field's text. Returns nothing for a field that is empty.
fn to_written(element_text: String) -> Option<String> {
    (!element_text.is_empty()).then_some(element_text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::package_manifests::maven_pom::tests::read_pom;
    use crate::read_result::build_files::maven_pom_rows::MavenParent;

    /// Holds a POM with every row that the reader reads, a comment, a CDATA section and entities.
    const POM: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <!-- the parent is one folder up -->
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.5.0</version>
    <relativePath>../pom.xml</relativePath>
  </parent>
  <groupId>com.acme</groupId>
  <artifactId>freight</artifactId>
  <version>${revision}</version>
  <packaging>pom</packaging>
  <modules>
    <module>api</module>
    <module>worker</module>
  </modules>
  <properties>
    <revision>1.4.0</revision>
    <jackson.version><![CDATA[2.19.0]]></jackson.version>
    <motto>fast &amp; <!-- and --> safe &#38; &lt;sound&gt; &company;</motto>
    <skipTests/>
  </properties>
  <dependencyManagement>
    <dependencies>
      <dependency>
        <groupId>org.springframework.cloud</groupId>
        <artifactId>spring-cloud-dependencies</artifactId>
        <version>2025.0.0</version>
        <type>pom</type>
        <scope>import</scope>
      </dependency>
    </dependencies>
  </dependencyManagement>
  <dependencies>
    <dependency>
      <groupId>com.fasterxml.jackson.core</groupId>
      <artifactId>jackson-databind</artifactId>
      <version>${jackson.version}</version>
      <exclusions>
        <exclusion>
          <groupId>excluded.group</groupId>
          <artifactId>excluded-artifact</artifactId>
        </exclusion>
      </exclusions>
    </dependency>
    <dependency
        >
      <groupId> org.junit.jupiter </groupId>
      <artifactId>junit-jupiter</artifactId>
      <scope>test</scope>
      <classifier>tests</classifier>
      <optional>true</optional>
    </dependency>
  </dependencies>
</project>
"#;

    /// Returns a constant with its line.
    fn to_constant(constant_name: &str, constant_value: &str, line: usize) -> BuildConstant {
        BuildConstant {
            name: constant_name.to_owned(),
            value: constant_value.to_owned(),
            line,
        }
    }

    #[test]
    fn reads_the_project_the_parent_the_modules_and_the_properties() {
        let maven_pom = read_pom(POM);
        assert_eq!(
            (
                maven_pom.path.as_str(),
                maven_pom.group_id.as_deref(),
                maven_pom.artifact_id.as_deref()
            ),
            ("pom.xml", Some("com.acme"), Some("freight"))
        );
        assert_eq!(
            (maven_pom.version.as_deref(), maven_pom.packaging.as_deref()),
            (Some("${revision}"), Some("pom"))
        );
        assert_eq!(
            maven_pom.parent,
            Some(MavenParent {
                group_id: "org.springframework.boot".to_owned(),
                artifact_id: "spring-boot-starter-parent".to_owned(),
                version: Some("3.5.0".to_owned()),
                relative_path: Some("../pom.xml".to_owned()),
                line: 4,
            })
        );
        assert_eq!(maven_pom.modules, ["api", "worker"]);
        assert_eq!(
            maven_pom.properties,
            [
                to_constant("revision", "1.4.0", 19),
                to_constant("jackson.version", "2.19.0", 20),
                to_constant("motto", "fast &  safe & <sound> &company;", 21),
                to_constant("skipTests", "", 22),
            ]
        );
        assert_eq!((maven_pom.relocation, maven_pom.source_repository), (None, None));
    }

    #[test]
    fn reads_the_dependencies_with_the_version_as_written() {
        let maven_pom = read_pom(POM);
        assert_eq!(
            maven_pom.managed_dependencies,
            [MavenDependency {
                group_id: "org.springframework.cloud".to_owned(),
                artifact_id: "spring-cloud-dependencies".to_owned(),
                version: Some("2025.0.0".to_owned()),
                scope: Some("import".to_owned()),
                dependency_type: Some("pom".to_owned()),
                line: 26,
                ..MavenDependency::default()
            }]
        );
        assert_eq!(
            maven_pom.dependencies,
            [
                MavenDependency {
                    group_id: "com.fasterxml.jackson.core".to_owned(),
                    artifact_id: "jackson-databind".to_owned(),
                    version: Some("${jackson.version}".to_owned()),
                    line: 36,
                    ..MavenDependency::default()
                },
                MavenDependency {
                    group_id: "org.junit.jupiter".to_owned(),
                    artifact_id: "junit-jupiter".to_owned(),
                    scope: Some("test".to_owned()),
                    classifier: Some("tests".to_owned()),
                    is_optional: true,
                    line: 47,
                    ..MavenDependency::default()
                },
            ]
        );
    }

    #[test]
    fn skips_the_dependencies_of_the_build_of_a_plugin_and_of_a_profile() {
        let maven_pom = read_pom(
            "<project>\n<build><plugins><plugin><dependencies><dependency><groupId>plugin.group</groupId>\
             <artifactId>plugin-dependency</artifactId></dependency></dependencies></plugin></plugins></build>\n\
             <profiles><profile><dependencies><dependency><groupId>profile.group</groupId>\
             <artifactId>profile-dependency</artifactId></dependency></dependencies><dependencyManagement>\
             <dependencies><dependency><groupId>profile.group</groupId><artifactId>managed</artifactId></dependency>\
             </dependencies></dependencyManagement><properties><profile.property>1</profile.property></properties>\
             <modules><module>profile-module</module></modules></profile></profiles>\n\
             <dependencies><dependency><artifactId>no-group</artifactId></dependency>\n\
             <dependency><groupId>own.group</groupId><artifactId>own-dependency</artifactId></dependency>\
             </dependencies>\n</project>",
        );
        let dependency_names: Vec<_> = maven_pom
            .dependencies
            .iter()
            .map(|maven_dependency| maven_dependency.artifact_id.as_str())
            .collect();
        assert_eq!(
            (dependency_names, maven_pom.dependencies[0].line),
            (vec!["own-dependency"], 5)
        );
        assert_eq!(
            (
                maven_pom.managed_dependencies.len(),
                maven_pom.properties.len(),
                maven_pom.modules.len()
            ),
            (0, 0, 0)
        );
    }

    #[test]
    fn reads_the_relocation_the_source_repository_and_an_empty_relative_path() {
        let maven_pom = read_pom(
            "<pom:project xmlns:pom=\"http://maven.apache.org/POM/4.0.0\">\n\
             <pom:parent><pom:groupId>com.acme</pom:groupId>\
             <pom:artifactId>parent</pom:artifactId><pom:relativePath/></pom:parent>\n\
             <pom:scm><pom:url>https://example.com/acme/freight</pom:url>\
             <pom:connection>scm:git:https://example.com/acme/freight.git</pom:connection><pom:tag>v1.4.0</pom:tag>\
             </pom:scm>\n<pom:distributionManagement><pom:relocation><pom:groupId>com.acme.freight</pom:groupId>\
             <pom:artifactId>freight-core</pom:artifactId></pom:relocation></pom:distributionManagement>\n\
             </pom:project>",
        );
        assert_eq!(
            maven_pom.parent,
            Some(MavenParent {
                group_id: "com.acme".to_owned(),
                artifact_id: "parent".to_owned(),
                version: None,
                relative_path: Some(String::new()),
                line: 2,
            })
        );
        assert_eq!(
            maven_pom.source_repository,
            Some(MavenSourceRepository {
                url: Some("https://example.com/acme/freight".to_owned()),
                connection: Some("scm:git:https://example.com/acme/freight.git".to_owned()),
                tag: Some("v1.4.0".to_owned()),
            })
        );
        assert_eq!(
            maven_pom.relocation,
            Some(MavenRelocation {
                group_id: Some("com.acme.freight".to_owned()),
                artifact_id: Some("freight-core".to_owned()),
                version: None,
            })
        );
    }
}

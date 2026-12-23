//! Resolves the names inside `${...}` in the texts of a Maven module with the values of its POMs.

use crate::import_resolver::jvm_workspaces::maven_modules::MavenModule;
use crate::read_result::build_files::BuildConstant;

/// Limits the names that one text resolves. A property can name itself, and one property can name many others.
const MAXIMUM_RESOLVED_NAMES: usize = 64;

/// Limits the bytes of a group, an artifact or a property. A longer text names no module.
const MAXIMUM_VALUE_BYTES: usize = 256;

impl<'poms> MavenModule<'poms> {
    /// Replaces the names inside a group and an artifact. Returns nothing if either one is past a limit.
    pub(super) fn interpolate_pair(&self, group_id: &str, artifact_id: &str) -> Option<(String, String)> {
        Some((
            self.interpolate_text(group_id, &mut 0)?,
            self.interpolate_text(artifact_id, &mut 0)?,
        ))
    }

    /// Replaces each `${name}` of a text with the value of the project or of a property. A name with no value stays as
    /// written. Returns nothing for a text past the limit of bytes or of resolved names. `resolved_count` counts the
    /// names over the whole text.
    fn interpolate_text(&self, written_text: &str, resolved_count: &mut usize) -> Option<String> {
        if written_text.len() > MAXIMUM_VALUE_BYTES {
            return None;
        }
        let mut resolved_text = String::with_capacity(written_text.len());
        let mut unread_text = written_text;
        while let Some((before_name, after_start)) = unread_text.split_once("${") {
            // keep the text before the name. a `${` that nothing closes stays as written
            resolved_text.push_str(before_name);
            let Some((value_name, after_name)) = after_start.split_once('}') else {
                resolved_text.push_str("${");
                unread_text = after_start;
                continue;
            };
            unread_text = after_name;

            // count the name and resolve the names inside its value
            *resolved_count += 1;
            if *resolved_count > MAXIMUM_RESOLVED_NAMES {
                return None;
            }
            let named_text = match self.find_value(value_name) {
                Some(named_value) => self.interpolate_text(named_value, resolved_count)?,
                None => format!("${{{value_name}}}"),
            };
            resolved_text.push_str(&named_text);
        }

        // add the text after the last name
        resolved_text.push_str(unread_text);
        Some(resolved_text)
    }

    /// Finds the value that a name inside `${...}` stands for. A value of the project comes before a property.
    fn find_value(&self, value_name: &str) -> Option<&'poms str> {
        let project_value = value_name
            .strip_prefix("project.")
            .and_then(|project_name| self.find_project_value(project_name));
        project_value.or_else(|| self.find_property(value_name))
    }

    /// Finds a property's value. The module's own property wins over a parent's, and a later one over an earlier one
    /// of the same POM.
    fn find_property(&self, property_name: &str) -> Option<&'poms str> {
        // list the properties from the farthest parent down to the module. a later property wins in the map
        let farthest_first = self.pom_lineage.iter().rev();
        let written_properties = farthest_first.flat_map(|maven_pom| &maven_pom.properties);
        let to_entry = |pom_property: &'poms BuildConstant| (pom_property.name.as_str(), pom_property.value.as_str());

        // keep the map for the lookups that follow
        let pom_properties = self
            .pom_properties
            .get_or_init(|| written_properties.map(to_entry).collect());
        pom_properties.get(property_name).copied()
    }

    /// Returns what the module's POM writes for its group, its artifact or its version. A module with no group or
    /// version of its own takes what its `parent` element writes.
    pub(super) fn find_project_value(&self, value_name: &str) -> Option<&'poms str> {
        let maven_pom = *self.pom_lineage.first()?;
        let maven_parent = maven_pom.parent.as_ref();
        match value_name {
            "groupId" => maven_pom
                .group_id
                .as_deref()
                .or_else(|| maven_parent.map(|maven_parent| maven_parent.group_id.as_str())),
            "artifactId" => maven_pom.artifact_id.as_deref(),
            "version" => maven_pom
                .version
                .as_deref()
                .or_else(|| maven_parent.and_then(|maven_parent| maven_parent.version.as_deref())),
            "parent.groupId" => maven_parent.map(|maven_parent| maven_parent.group_id.as_str()),
            "parent.artifactId" => maven_parent.map(|maven_parent| maven_parent.artifact_id.as_str()),
            "parent.version" => maven_parent.and_then(|maven_parent| maven_parent.version.as_deref()),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_result::build_files::maven_pom_rows::MavenPom;
    use std::cell::OnceCell;

    #[test]
    fn stops_at_the_limits_of_one_text() {
        // write a property that names itself, one that names ten others ten levels deep, and a long one
        let to_property = |property_name: &str, property_value: &str| BuildConstant {
            name: property_name.to_owned(),
            value: property_value.to_owned(),
            line: 1,
        };
        let mut pom_properties = vec![
            to_property("own", "${own}"),
            to_property("long", &"a".repeat(MAXIMUM_VALUE_BYTES + 1)),
            to_property("name", "first"),
            to_property("name", "core"),
        ];
        pom_properties.extend((0..10).map(|nesting_level| {
            to_property(
                &format!("level{nesting_level}"),
                &format!("${{level{}}}", nesting_level + 1).repeat(10),
            )
        }));
        let maven_pom = MavenPom {
            properties: pom_properties,
            ..MavenPom::default()
        };
        let maven_module = MavenModule {
            folder: "",
            pom_lineage: vec![&maven_pom],
            pom_properties: OnceCell::new(),
        };

        // resolve nothing past a limit. a name with no value stays as written, and the later property wins
        let interpolate_text = |written_text: &str| maven_module.interpolate_text(written_text, &mut 0);
        for written_text in ["${own}", "${level0}", "${long}"] {
            assert_eq!(interpolate_text(written_text), None);
        }
        assert_eq!(
            interpolate_text("${name}-${missing}-${unclosed").as_deref(),
            Some("core-${missing}-${unclosed")
        );
    }
}

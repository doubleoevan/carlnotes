//! Adds each Maven module of a snapshot with the modules that its dependencies name. A module inherits the
//! dependencies and the properties of each parent POM that its `relativePath` reaches.

mod pom_values;

use std::cell::OnceCell;
use std::collections::HashMap;

use crate::import_resolver::jvm_workspaces::{POM_FILE_NAME, WorkspaceDependencies};
use crate::import_resolver::workspace_builds::WorkspaceDependency;
use crate::read_result::build_files::maven_pom_rows::{MavenDependency, MavenPom};
use crate::repository_path::{join_path, to_file_name, to_folder};

/// Limits the parents that a module's inheritance follows.
const MAXIMUM_PARENT_DEPTH: usize = 8;

/// Lists the folders of the modules with a group and an artifact, in the order of their folder names.
type ModuleFolders<'poms> = HashMap<(String, String), Vec<&'poms str>>;

/// Holds one module with the POMs that it inherits from.
struct MavenModule<'poms> {
    /// Holds the module's folder.
    folder: &'poms str,
    /// Lists the module's own POM and then each parent.
    pom_lineage: Vec<&'poms MavenPom>,
    /// Finds a property's value by its name, once a text has named a property.
    pom_properties: OnceCell<HashMap<&'poms str, &'poms str>>,
}

/// Adds each Maven module with the modules that its dependencies name.
pub(super) fn add_maven_dependencies(
    maven_poms: &HashMap<&str, Box<MavenPom>>,
    workspace_dependencies: &mut WorkspaceDependencies,
) {
    // list the modules by their folder names, so that modules below one folder follow each other
    let mut every_folder: Vec<&str> = maven_poms.keys().copied().collect();
    every_folder.sort_unstable_by(|first_folder, second_folder| first_folder.split('/').cmp(second_folder.split('/')));

    // list the folders of the modules with each group and artifact
    let mut module_folders = ModuleFolders::new();
    for module_folder in &every_folder {
        workspace_dependencies.add_workspace(module_folder);

        // skip a module whose group or artifact is unknown. no dependency can name it
        if let Some(module_coordinate) = MavenModule::new(maven_poms, module_folder).to_coordinate() {
            module_folders.entry(module_coordinate).or_default().push(module_folder);
        }
    }

    // add the dependencies of each module and of its parents, up to the limit of the snapshot
    for module_folder in &every_folder {
        let maven_module = MavenModule::new(maven_poms, module_folder);
        for maven_dependency in maven_module.list_dependencies() {
            if !workspace_dependencies.count_read(1) {
                return;
            }

            // keep a dependency that names another module
            if let Some(workspace_dependency) = maven_module.to_workspace_dependency(maven_dependency, &module_folders)
            {
                workspace_dependencies.add_dependency(module_folder, workspace_dependency);
            }
        }
    }
}

/// Chooses the module that a dependency names from the modules with its group and artifact, which are in the order of
/// their folder names. The module that shares the most leading folders with the depending module wins, then the
/// folder that sorts first.
fn choose_module_folder<'poms>(candidate_folders: &[&'poms str], module_folder: &str) -> Option<&'poms str> {
    let count_shared_folders = |candidate_folder: &str| {
        let folder_pairs = candidate_folder.split('/').zip(module_folder.split('/'));
        folder_pairs
            .take_while(|(candidate_part, module_part)| candidate_part == module_part)
            .count()
    };

    // read the candidates around the module's own place. no other candidate shares more folders with the module
    let own_place =
        candidate_folders.partition_point(|candidate_folder| candidate_folder.split('/').lt(module_folder.split('/')));
    let nearest_folders = candidate_folders.iter().skip(own_place.saturating_sub(1)).take(2);
    let shared_count = nearest_folders
        .map(|candidate_folder| count_shared_folders(candidate_folder))
        .max()?;

    // take the first candidate below the shared folders
    let shared_folders = || module_folder.split('/').take(shared_count);
    let first_place = candidate_folders
        .partition_point(|candidate_folder| candidate_folder.split('/').take(shared_count).lt(shared_folders()));
    candidate_folders.get(first_place).copied()
}

/// Says whether the modules that depend on a module also see one of its dependencies. Returns nothing for a scope
/// that the module's own code cannot compile against.
fn to_exported_scope(maven_dependency: &MavenDependency) -> Option<bool> {
    match maven_dependency.scope.as_deref() {
        None | Some("compile") => Some(true),
        Some("provided" | "test") => Some(false),
        Some(_) => None,
    }
}

impl<'poms> MavenModule<'poms> {
    /// Reads a module's POM and then each parent that `relativePath` reaches among the snapshot's POMs.
    fn new(maven_poms: &'poms HashMap<&str, Box<MavenPom>>, module_folder: &'poms str) -> Self {
        // follow the parents from the module's own POM until a folder has no POM
        let mut pom_lineage: Vec<&MavenPom> = Vec::new();
        let mut next_folder = Some(module_folder.to_owned());
        while let Some(current_folder) = next_folder.take() {
            let Some(maven_pom) = maven_poms.get(current_folder.as_str()) else {
                break;
            };

            // stop at a POM that does not name the artifact that the child asks for, and at the depth limit
            let is_named_parent = pom_lineage.last().is_none_or(|child_pom| {
                let maven_parent = child_pom.parent.as_ref();
                maven_pom.artifact_id.as_ref() == maven_parent.map(|maven_parent| &maven_parent.artifact_id)
            });
            if !is_named_parent || pom_lineage.len() > MAXIMUM_PARENT_DEPTH {
                break;
            }

            // keep the POM and follow its `relativePath` to the next parent
            pom_lineage.push(maven_pom);
            next_folder = to_parent_folder(maven_pom, &current_folder);
        }
        Self {
            folder: module_folder,
            pom_lineage,
            pom_properties: OnceCell::new(),
        }
    }

    /// Lists the dependencies that the module's POM and then each parent writes.
    fn list_dependencies(&self) -> impl Iterator<Item = &'poms MavenDependency> {
        self.pom_lineage.iter().flat_map(|maven_pom| &maven_pom.dependencies)
    }

    /// Returns the group and artifact of the module. A module with no group takes its parent's.
    fn to_coordinate(&self) -> Option<(String, String)> {
        self.interpolate_pair(
            self.find_project_value("groupId")?,
            self.find_project_value("artifactId")?,
        )
    }

    /// Finds the module that one of the module's dependencies names. Returns nothing for a dependency outside the
    /// snapshot and for a scope that the module's code cannot compile against.
    fn to_workspace_dependency(
        &self,
        maven_dependency: &MavenDependency,
        module_folders: &ModuleFolders<'_>,
    ) -> Option<WorkspaceDependency> {
        let is_exported = to_exported_scope(maven_dependency)?;
        let dependency_coordinate = self.interpolate_pair(&maven_dependency.group_id, &maven_dependency.artifact_id)?;
        let dependency_folder = choose_module_folder(module_folders.get(&dependency_coordinate)?, self.folder)?;
        Some(WorkspaceDependency {
            folder: dependency_folder.to_owned(),
            is_exported,
        })
    }
}

/// Returns the folder of the POM that a parent's `relativePath` names. No `relativePath` leads to the folder above,
/// and an empty one leads to no file of the snapshot.
fn to_parent_folder(maven_pom: &MavenPom, pom_folder: &str) -> Option<String> {
    let maven_parent = maven_pom.parent.as_ref()?;
    match maven_parent.relative_path.as_deref() {
        None => join_path(pom_folder, ".."),
        Some("") => None,
        Some(pom_path) if to_file_name(pom_path) == POM_FILE_NAME => join_path(pom_folder, to_folder(pom_path)),
        Some(other_file) if other_file.ends_with(".xml") => None,
        Some(parent_folder) => join_path(pom_folder, parent_folder),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import_resolver::jvm_workspaces::list_jvm_workspaces;
    use crate::import_resolver::jvm_workspaces::tests::{CONFIG_PATHS, list_dependency_folders, to_manifest_texts};
    use crate::import_resolver::workspace_builds::WorkspaceBuilds;

    /// Writes a module's POM below the parent `com.acme:shop` with the dependencies that the test names.
    fn to_module_pom(artifact_id: &str, dependencies_text: &str) -> String {
        format!(
            "<project><parent><groupId>com.acme</groupId><artifactId>shop</artifactId>\
             <version>${{revision}}</version></parent><artifactId>{artifact_id}</artifactId>\
             <dependencies>{dependencies_text}</dependencies></project>"
        )
    }

    #[test]
    fn follows_maven_compile_scope_from_module_to_module() {
        let root_pom = "<project><groupId>com.acme</groupId><artifactId>shop</artifactId>\
            <version>${revision}</version><packaging>pom</packaging>\
            <properties><revision>1.4.0</revision><core.artifact>core</core.artifact></properties>\
            <modules><module>api</module><module>tools</module><module>core</module><module>web</module></modules>\
            </project>";
        let core_dependency = "<dependency><groupId>${project.groupId}</groupId>\
            <artifactId>${core.artifact}</artifactId><version>${project.version}</version></dependency>";
        let api_dependency = "<dependency><groupId>com.acme</groupId><artifactId>api</artifactId>\
            <version>${revision}</version><scope>compile</scope></dependency>";
        let manifest_texts = to_manifest_texts(&[
            ("pom.xml", root_pom),
            ("api/pom.xml", &to_module_pom("api", "")),
            ("tools/pom.xml", &to_module_pom("tools", "")),
            ("core/pom.xml", &to_module_pom("core", api_dependency)),
            ("web/pom.xml", &to_module_pom("web", core_dependency)),
        ]);
        let jvm_workspaces = list_jvm_workspaces(&manifest_texts);
        let workspace_builds = WorkspaceBuilds::new(&jvm_workspaces);

        // `web` names `core` through two properties, and `core` passes `api` on
        assert_eq!(
            workspace_builds.choose_paths("web/src/main/java/com/acme/Web.java", &CONFIG_PATHS),
            [0]
        );
        assert_eq!(
            workspace_builds.choose_paths("tools/src/main/java/com/acme/Cli.java", &CONFIG_PATHS),
            [1]
        );
        let workspace_folders: Vec<&str> = jvm_workspaces
            .iter()
            .map(|build_workspace| build_workspace.folder.as_str())
            .collect();
        assert_eq!(workspace_folders, ["", "api", "core", "tools", "web"]);
    }

    #[test]
    fn keeps_a_test_scope_dependency_to_its_own_module() {
        let test_dependency = "<dependency><groupId>com.acme</groupId><artifactId>api</artifactId>\
            <scope>test</scope></dependency><dependency><groupId>com.acme</groupId>\
            <artifactId>tools</artifactId><scope>runtime</scope></dependency>";
        let core_dependency = "<dependency><groupId>com.acme</groupId><artifactId>core</artifactId></dependency>";
        let manifest_texts = to_manifest_texts(&[
            (
                "pom.xml",
                "<project><groupId>com.acme</groupId><artifactId>shop</artifactId></project>",
            ),
            ("api/pom.xml", &to_module_pom("api", "")),
            ("tools/pom.xml", &to_module_pom("tools", "")),
            ("core/pom.xml", &to_module_pom("core", test_dependency)),
            ("web/pom.xml", &to_module_pom("web", core_dependency)),
        ]);
        let workspace_builds = WorkspaceBuilds::new(&list_jvm_workspaces(&manifest_texts));

        // `core` sees `api` and never the runtime dependency. `web` sees neither, so nothing settles the name
        assert_eq!(
            workspace_builds.choose_paths("core/src/test/java/com/acme/CoreTest.java", &CONFIG_PATHS),
            [0]
        );
        assert_eq!(
            workspace_builds.choose_paths("web/src/main/java/com/acme/Web.java", &CONFIG_PATHS),
            [0, 1]
        );
    }

    #[test]
    fn chooses_the_nearest_of_two_modules_with_one_group_and_artifact() {
        let common_dependency = "<dependency><groupId>com.acme</groupId><artifactId>common</artifactId></dependency>";
        let root_pom = "<project><groupId>com.acme</groupId><artifactId>shop</artifactId></project>";
        let manifest_texts = to_manifest_texts(&[
            ("first/pom.xml", root_pom),
            ("first/common/pom.xml", &to_module_pom("common", "")),
            ("first/app/pom.xml", &to_module_pom("app", common_dependency)),
            ("second/pom.xml", root_pom),
            ("second/common/pom.xml", &to_module_pom("common", "")),
            ("second/app/pom.xml", &to_module_pom("app", common_dependency)),
        ]);
        let jvm_workspaces = list_jvm_workspaces(&manifest_texts);

        // each `app` depends on the `common` of its own build, whatever order the read meets the modules in
        assert_eq!(list_dependency_folders(&jvm_workspaces, "first/app"), ["first/common"]);
        assert_eq!(
            list_dependency_folders(&jvm_workspaces, "second/app"),
            ["second/common"]
        );
    }

    #[test]
    fn resolves_a_property_in_the_module_that_inherits_it() {
        let parent_pom = "<project><groupId>com.acme</groupId><artifactId>shop</artifactId><version>1</version>\
            <properties><shared.artifact>api</shared.artifact></properties><dependencies><dependency>\
            <groupId>${project.groupId}</groupId><artifactId>${shared.artifact}</artifactId></dependency>\
            </dependencies></project>";
        let web_pom = "<project><parent><groupId>com.acme</groupId><artifactId>shop</artifactId>\
            <version>1</version></parent><artifactId>web</artifactId>\
            <properties><shared.artifact>tools</shared.artifact></properties></project>";
        let manifest_texts = to_manifest_texts(&[
            ("pom.xml", parent_pom),
            ("api/pom.xml", &to_module_pom("api", "")),
            ("tools/pom.xml", &to_module_pom("tools", "")),
            ("web/pom.xml", web_pom),
        ]);
        let jvm_workspaces = list_jvm_workspaces(&manifest_texts);
        let to_dependency_folders = |workspace_folder: &str| list_dependency_folders(&jvm_workspaces, workspace_folder);

        // the parent's dependency names `tools` in `web`. the module's own property wins. the other modules inherit the
        // dependency on `api`, and `api` never depends on itself
        assert_eq!(to_dependency_folders("web"), ["tools"]);
        assert_eq!(to_dependency_folders("tools"), ["api"]);
        assert_eq!(to_dependency_folders("api"), [""; 0]);
    }

    #[test]
    fn chooses_a_module_by_the_folders_that_it_shares() {
        // list the modules with one group and artifact by their folder names
        let candidate_folders = ["", "a", "a/b/common", "a/c/common", "a-b/common", "d/common"];
        let to_choice = |module_folder: &str| choose_module_folder(&candidate_folders, module_folder);
        assert_eq!(to_choice("a/c/app"), Some("a/c/common"));
        assert_eq!(to_choice("a/d/app"), Some("a"));
        assert_eq!(to_choice("a-b/app"), Some("a-b/common"));
        assert_eq!(to_choice("z/app"), Some(""));

        // the module that shares every folder is the module itself, and no module is chosen from none
        assert_eq!(to_choice("a/b/common"), Some("a/b/common"));
        assert_eq!(choose_module_folder(&[], "a"), None);
    }
}

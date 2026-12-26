//! Resolve template tags and implicit imports within the declaring project.
use super::component_script::ComponentScript;
use super::imported_tags::{list_local_names, to_camel_name, to_component_name};
use super::library_tags::{find_library_tag, package_site};
use super::nested_walk::NestedWalk;
use crate::file_reading::FileReading;
use crate::import_resolver::{ImportResolution, ImportResolver};
use crate::package_call_sites::imported_calls::ScriptSyntax;
use crate::package_call_sites::script_call_sites::to_specifier_package;
use crate::read_result::PackageCallSite;
use crate::read_result::{SourceCall, SourceFile};
use crate::repository_map::file_imports::MAXIMUM_CALLS;
use crate::repository_path::{join_path, strip_folder, to_file_name, to_folder, to_folder_chain};
use crate::syntax_tree::{to_string_value, to_text};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

/// Preserve the scope, spelling, line and call status without storing a resolved path.
type PendingName = (&'static str, String, usize, bool);

/// Keep only facts whose destination depends on another file's exports.
#[derive(Debug, Default)]
pub struct FrameworkLinks {
    /// Bound searches to this project and its declared layers.
    root: String,
    /// Try layers only after the project itself.
    layers: std::sync::Arc<Vec<String>>,
    /// Group declarations by the environment that sees them.
    exports: Vec<(&'static str, String)>,
    /// Limit automatic exports to folders that the framework scans.
    export_scope: Option<&'static str>,
    /// Follow literal export stars into nested folders.
    export_stars: Vec<String>,
    /// Record unresolved reads and calls at their original lines.
    names: Arc<[PendingName]>,
    /// Keep a global registration together with the selected import it refers to.
    registrations: Vec<(String, String)>,
    /// Wait for application registrations before falling back to a library.
    possible_sites: BTreeMap<(String, usize), PackageCallSite>,
}

impl FrameworkLinks {
    /// Share identical unresolved names but resolve each file against its own project.
    pub(crate) fn share_names(&mut self, earlier: &Self) {
        if self.names == earlier.names {
            self.names = Arc::clone(&earlier.names);
        }
    }
}

/// Add the reference once per target and keep each actual call.
fn add_call(file: &mut SourceFile, name: &str, path: &str, line: usize) {
    if path == file.path {
        return;
    }
    file.references.push(path.into());
    if file.calls.len() < MAXIMUM_CALLS {
        file.calls.push(SourceCall {
            name: name.into(),
            path: path.into(),
            line,
        });
    }
}

/// Follow the page's own loader and its layout ancestors.
fn add_loaders(file: &mut SourceFile, resolver: &ImportResolver, root: &str) {
    file.unresolved.retain(|name| {
        !matches!(&**name, "./$types" | "$service-worker") && !name.starts_with("$app/") && !name.starts_with("$env/")
    });
    let file_name = to_file_name(&file.path);
    // Pair only pages and layouts with their loaders.
    if !matches!(file_name, "+page.svelte" | "+layout.svelte") {
        return;
    }
    let current = to_folder(&file.path);
    for folder in to_folder_chain(current).take(64) {
        for name in ["+page", "+layout"] {
            // Exclude page loaders from ancestor layouts.
            if name == "+page" && (folder != current || file_name != "+page.svelte") {
                continue;
            }
            for suffix in [".ts", ".js", ".server.ts", ".server.js", ".svelte"] {
                let Some(path) = join_path(folder, &format!("{name}{suffix}")) else {
                    continue;
                };
                // Keep selected siblings and avoid a self reference.
                if path != file.path && resolver.contains_file(&path) {
                    file.references.push(path.as_str().into());
                }
            }
        }
        // Stop at the application boundary.
        if folder == root || to_file_name(folder) == "routes" {
            break;
        }
    }
}

/// Read the names that explicit imports leave to a framework.
pub fn read_links(
    syntax: &ScriptSyntax<'_, '_>,
    component: Option<&ComponentScript>,
    resolver: &ImportResolver,
    reading: &mut FileReading,
    should_read_packages: bool,
) {
    let file = &mut reading.source_file;
    let Some((root, project)) = resolver.framework_projects.find(&file.path) else {
        return;
    };
    // Link SvelteKit loaders before checking explicit imports.
    if project.is_sveltekit {
        add_loaders(file, resolver, root);
    }
    if component.is_some() {
        file.routes.clear();
    } else if project.is_sveltekit || project.is_nuxt {
        // Identify server entry points by the complete module name.
        let filename = to_file_name(&file.path);
        let module_name = filename.rsplit_once('.').map_or(filename, |(stem, _)| stem);
        let handlers: &[&str] = match module_name {
            "+server" => &["GET", "POST", "DELETE", "PUT", "PATCH", "OPTIONS", "HEAD"],
            "+page.server" | "+layout.server" => &["load", "actions"],
            "+page" | "+layout" => &["load"],
            "hooks.server" => &["handle"],
            _ => &[],
        };
        if project.is_sveltekit && !handlers.is_empty() {
            file.routes = file
                .symbols
                .iter()
                .filter(|symbol| symbol.exported && handlers.contains(&&*symbol.name))
                // Keep original lines for the route index.
                .map(|symbol| symbol.line as usize)
                .collect();
        }
        let relative = strip_folder(&file.path, root).unwrap_or_default();
        // Limit implicit server routes to installed Nuxt projects.
        if project.has_nuxt_dependency
            && ["server/api/", "server/routes/", "server/middleware/"]
                .iter()
                .any(|dir| relative.starts_with(dir))
        {
            // Locate the default handler in the original file.
            file.routes = syntax
                .source_text
                .lines()
                .enumerate()
                .filter_map(|(index, line)| line.trim_start().starts_with("export default ").then_some(index + 1))
                .collect();
        }
    }
    // Skip ordinary modules without framework bindings.
    let code = syntax.source_text;
    let is_global = code.contains(".component(") || file.path.ends_with(".d.ts");
    let implicit_functions = project.declared_names.has_functions();
    if !project.is_nuxt && !implicit_functions && component.is_none() && !is_global {
        return;
    }
    // Separate server utilities from browser imports.
    let relative = strip_folder(&file.path, root).unwrap_or(&file.path);
    let scope = if relative.starts_with("server/") {
        "server"
    } else {
        "app"
    };
    let mut links = FrameworkLinks {
        root: root.to_owned(),
        layers: project.layers.clone(),
        ..FrameworkLinks::default()
    };
    // Restrict implicit exports to scanned folders.
    let export_scope = project.export_scope(relative);
    links.export_scope = export_scope;
    if let Some(folder_scope) = export_scope {
        links.exports.extend(
            file.symbols
                .iter()
                .filter(|item| item.exported)
                .map(|item| (folder_scope, item.name.to_string())),
        );
    }

    // Match registrations to the import binding rather than the imported file's spelling.
    let mut options = HashMap::new();
    let mut referenced_names = HashSet::new();
    let mut pending_names = Vec::new();
    let mut tree_walk = NestedWalk::new(syntax.root);
    while let Some(node) = tree_walk.next_node() {
        // Only plain export stars expose all the named declarations of the selected target.
        if node.kind() == "export_statement"
            && node.child(1).is_some_and(|item| item.kind() == "*")
            && let Some(module) = node
                .child_by_field_name("source")
                .and_then(|node| to_string_value(node, code))
            // Resolve the literal within the selected project.
            && let ImportResolution::File(path) = resolver.resolve(&file.path, module)
            && links.export_stars.len() < crate::syntax_tree::MAXIMUM_LINKS
        {
            links.export_stars.push(path);
        }

        // Name default exports after their files.
        if node.kind() == "export_statement"
            && let Some(folder_scope) = export_scope
            && node.child(1).is_some_and(|child| child.kind() == "default")
        {
            let stem = to_file_name(&file.path).split('.').next().unwrap_or_default();
            links.exports.push((folder_scope, to_camel_name(stem)));
        }

        // Only an unbound value can be implicit.
        if (project.is_nuxt || implicit_functions)
            && matches!(node.kind(), "identifier" | "shorthand_property_identifier")
            && syntax.scopes.to_binding(node).is_none()
            && syntax.scopes.find_module_name(to_text(node, code)).is_none()
        {
            let is_call = tree_walk.find_ancestor(1).is_some_and(|parent| {
                // Distinguish a function call from a plain value use.
                parent.kind() == "call_expression" && parent.child_by_field_name("function") == Some(node)
            });
            let name = to_text(node, code);
            let line = node.start_position().row + 1;
            if let Some((target, module, api)) = project.declared_names.resolve(resolver, name, false) {
                if let ImportResolution::File(path) = target {
                    // Link a selected local declaration.
                    if is_call {
                        add_call(file, name, &path, line)
                    } else {
                        // Keep a value dependency without inventing a call.
                        file.references.push(path.as_str().into())
                    }
                } else if should_read_packages
                    && is_call
                    && target == ImportResolution::Package
                    && let Some(package) = to_specifier_package(module)
                {
                    reading.call_sites.package_call_sites.push(package_site(
                        &file.path,
                        package.package_name,
                        api,
                        name,
                        line,
                    ));
                }
            } else if project.is_nuxt && (is_call || referenced_names.insert(name)) {
                // Keep each call line but store a plain value reference only once.
                pending_names.push((scope, name.to_owned(), line, is_call));
            }
        }

        // Take literal registrations and local aliases.
        let registration = match node.kind() {
            "call_expression"
                if is_global
                    && node
                        .child_by_field_name("function")
                        .is_some_and(|callee| to_text(callee, code).ends_with(".component")) =>
            {
                // Read the literal registration name and its binding.
                node.child_by_field_name("arguments")
                    .and_then(|args| Some((to_string_value(args.named_child(0)?, code)?, args.named_child(1)?, true)))
            }
            "pair"
                // Limit option aliases to the components object.
                if tree_walk
                    .find_ancestor(2)
                    .and_then(|outer| outer.child_by_field_name("key"))
                    .is_some_and(|key| to_text(key, code) == "components") =>
            {
                // Pair each alias with the imported value it names.
                node.child_by_field_name("key")
                    .zip(node.child_by_field_name("value"))
                    .map(|(key, value)| (to_text(key, code).trim_matches(['\'', '"']), value, false))
            }
            _ => None,
        };
        if let Some((name, binding, is_global)) = registration
            && let Some((_, binding_id)) = syntax.scopes.find_module_name(to_text(binding, code))
            && let Some((_, import)) = syntax.imports.to_import(binding_id)
            && let ImportResolution::File(path) = resolver.resolve(&file.path, &import.specifier)
        {
            // Match the registered name as a template would.
            let name = to_component_name(name);
            if is_global {
                links.registrations.push((name, path))
            } else {
                options.insert(name, path);
            }
        }
    }

    // Resolve a tag in source order, preserving the actual line even when it has no explicit import.
    if let Some(component) = component {
        let mut offset = 0;
        let mut line = 1;
        let own_name = to_component_name(to_file_name(&file.path).split('.').next().unwrap_or_default());
        // Walk the original tags in source order.
        for tag in &component.template_tags {
            line += code
                .as_bytes()
                .get(offset..tag.offset)
                .unwrap_or_default()
                .iter()
                .filter(|byte| **byte == b'\n')
                .count();
            // Advance the line counter once per tag.
            offset = offset.max(tag.offset);
            let local_names = list_local_names(&tag.name, component.framework);
            if local_names.is_empty()
                || local_names
                    .iter()
                    .any(|name| syntax.scopes.find_module_name(name).is_some())
            // Leave imported tags to the binding resolver.
            {
                continue;
            }
            let name = to_component_name(&tag.name);
            // Apply local options before automatic registration.
            if let Some(path) = options.get(&name) {
                add_call(file, &name, path, line);
                continue;
            }
            if name == own_name {
                continue;
            }
            // Search declared layers only after the owning project.
            let mut targets = resolver.find_tag_components(&file.path, &tag.name);
            for layer in links.layers.iter() {
                if !targets.is_empty() {
                    break;
                }
                targets = resolver.find_tag_components(&format!("{layer}/index.vue"), &tag.name);
            }
            // Prefer a single concrete component to its adjacent index module.
            if let [first, second] = targets
                && to_folder(first) == to_folder(second)
            {
                // Nuxt preserves acronym case. SvgIcon and SVGIcon can resolve differently.
                let component_index = usize::from(second.ends_with(".vue"));
                let component_path = &targets[component_index];
                if component_path.ends_with(".vue") && to_file_name(&targets[1 - component_index]).starts_with("index.")
                {
                    let stem = to_file_name(component_path).split('.').next().unwrap_or_default();
                    // Prefer the matching component stem over its index.
                    let index = if name.ends_with(&to_component_name(stem)) {
                        component_index
                    } else {
                        1 - component_index
                    };
                    targets = &targets[index..=index];
                }
            }
            // Consult generated declarations before global registrations.
            if targets.is_empty() {
                if let Some((target, module, api)) = project.declared_names.resolve(resolver, &name, true) {
                    if let ImportResolution::File(path) = target {
                        add_call(file, &name, &path, line)
                    } else if should_read_packages
                        && target == ImportResolution::Package
                        && let Some(package) = to_specifier_package(module)
                    {
                        // Preserve the exported API for named imports.
                        let export = if api == "default" {
                            &name
                        } else {
                            api
                        };
                        reading.call_sites.package_call_sites.push(package_site(
                            &file.path,
                            package.package_name,
                            export,
                            &name,
                            line,
                        ));
                    }
                    continue;
                }
                // Defer catalog matches until registrations are known.
                if should_read_packages
                    && file.path.ends_with(".vue")
                    && let Some(site) = find_library_tag(resolver, &file.path, &name, line)
                {
                    links.possible_sites.insert((name.clone(), line), site);
                }
                // Remember the unresolved tag and its source line.
                pending_names.push(("tag", name, line, true));
            } else if targets.len() == 1
                || targets.len() == 2
                    && targets.iter().any(|path| path.contains(".server."))
                    && targets.iter().any(|path| path.contains(".client."))
            {
                // Link both sides of a client and server pair.
                for path in targets {
                    add_call(file, &name, path, line);
                }
            }
        }
    }
    // Deduplicate targets before joining the files.
    file.references.sort_unstable();
    file.references.dedup();
    if !links.export_stars.is_empty()
        || !pending_names.is_empty()
        || !links.registrations.is_empty()
        || !links.exports.is_empty()
    {
        // Drop spare capacity before retaining a whole project.
        links.names = pending_names.into();
        links.exports.shrink_to_fit();
        reading.framework_links = Some(Box::new(links));
    }
}

mod implicit_exports;

/// Link every selected file after its peers have been parsed.
pub fn link_framework_files(readings: &mut [Box<FileReading>]) {
    let targets = implicit_exports::index_exports(readings);
    // Resolve callers only after seeing all declarations.
    for reading in readings.iter_mut() {
        let Some(mut links) = reading.framework_links.take() else {
            continue;
        };
        let file = &mut reading.source_file;
        let mut references = HashSet::new();
        // Search the caller’s project before its layers.
        for &(scope, ref name, line, is_call) in &*links.names {
            let target = std::iter::once(&links.root)
                .chain(links.layers.iter())
                .find_map(|folder| {
                    // Fall back to shared utilities outside the tag namespace.
                    targets.get(&(folder.clone(), scope, name.clone())).or_else(|| {
                        (scope != "tag")
                            .then(|| targets.get(&(folder.clone(), "shared", name.clone())))
                            .flatten()
                    })
                });
            // Use a library only when no code owns the name.
            if target.is_none()
                && scope == "tag"
                && let Some(site) = links.possible_sites.remove(&(name.clone(), line))
            {
                reading.call_sites.package_call_sites.push(site);
            }
            // Leave conflicting owners unresolved.
            let Some(Some(path)) = target else {
                continue;
            };
            if *path == file.path {
                continue;
            }
            // Apply the existing map call bound.
            if is_call && file.calls.len() < MAXIMUM_CALLS {
                add_call(file, name, path, line);
            } else if references.insert(path) {
                file.references.push(path.as_str().into());
            }
        }
        // Restore stable ordering after joining implicit links.
        file.references.sort_unstable();
        file.references.dedup();
        file.calls.sort_by_key(|call| call.line);
        let open_call_sites = &mut reading.call_sites.package_call_sites.unpacked_rows;
        open_call_sites.sort_by_key(|call_site| call_site.line);
        reading.call_sites.limit_calls(&file.path);
    }
}

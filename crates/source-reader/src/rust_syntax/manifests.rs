//! Lists what a `Cargo.toml` declares, with what its workspace root adds to it.

use crate::import_resolver::ImportResolver;
use crate::read_result::PackageManifest;

/// Returns a selected `Cargo.toml` as a manifest. A manifest that does not parse is no manifest.
pub fn cargo_manifest(manifest_path: &str, import_resolver: &ImportResolver) -> Option<PackageManifest> {
    let cargo_packages = &import_resolver.cargo_packages;
    let package = cargo_packages
        .package_of_manifest(manifest_path)
        .filter(|package| package.is_parsed)?;
    Some(PackageManifest::Cargo {
        // name the package and where its code starts
        path: package.manifest_path.clone(),
        package_name: package.name.clone(),
        workspace_path: package.workspace_path.clone(),
        rust_version: package.rust_version.clone(),
        root_paths: package.root_paths.clone(),
        source_file_count: package.source_file_count,
        has_library: package.library_root.is_some(),
        // list what the package declares
        is_publishable: package.is_publishable,
        patched_package_names: package.patched_package_names.clone(),
        requires: package.dependencies.clone(),
    })
}

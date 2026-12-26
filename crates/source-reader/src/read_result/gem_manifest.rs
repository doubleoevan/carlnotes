//! Holds the rows of a `Gemfile` and a gemspec as the source reader writes them.

use serde::Serialize;

/// Says where Bundler takes a gem from. The rows never hold the address of a server, because it can be private.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GemSource {
    /// Marks a gem whose server the file leaves open, because it names several servers or none.
    #[default]
    Unknown,
    /// Marks RubyGems.org.
    RubyGems,
    /// Marks another gem server.
    OtherServer,
    /// Marks a Git repository.
    Git,
    /// Marks a folder.
    Folder,
}

/// Holds one gem that a `Gemfile` or a gemspec declares.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GemRequirement {
    /// Names the gem.
    pub gem_name: String,
    /// Lists the requirements on the gem's version, such as `~> 8.0`.
    pub version_requirements: Vec<String>,
    /// Lists the gem's groups. A gem of the default group has none.
    pub groups: Vec<String>,
    /// Says where Bundler takes the gem from.
    pub source: GemSource,
    /// Holds the repository's folder that a `path:` names, which is the folder of the gem or one above it. Only the
    /// reader needs it.
    #[serde(skip)]
    pub folder: Option<String>,
    /// Says whether a condition decides about the gem or its version.
    pub is_conditional: bool,
    /// Holds the line of the declaration.
    pub line: usize,
}

/// Holds what a `Gemfile`, a `gems.rb` or a gemspec declares.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GemManifest {
    /// Holds the manifest's path.
    pub path: String,
    /// Names the gem that a gemspec describes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gem_name: Option<String>,
    /// Lists the requirements on the version of Ruby.
    pub ruby_requirements: Vec<String>,
    /// Holds the path of the file with the version of Ruby, as `ruby file: ".ruby-version"` names it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ruby_version_path: Option<String>,
    /// Lists the folders whose gemspec the file loads. Only the reader needs them.
    #[serde(skip)]
    pub gemspec_folders: Vec<String>,
    /// Lists the paths of the files that `eval_gemfile` reads into this one. Their lines count as lines of this file.
    pub evaluated_paths: Vec<String>,
    /// Says whether the file declares gems that the reader cannot name.
    pub has_unread_gems: bool,
    /// Lists the gems in line order.
    pub requires: Vec<GemRequirement>,
}

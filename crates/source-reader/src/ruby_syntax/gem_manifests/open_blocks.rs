//! Holds what the blocks and the conditions of a `Gemfile` say about the gems inside them.

use tree_sitter::Node;

use crate::read_result::gem_manifest::GemSource;
use crate::repository_path::join_path;
use crate::ruby_syntax::gem_manifests::literal_values::{CallArguments, LoopItem, list_literal_texts, to_literal_text};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::syntax_tree::{first_syntax_child, to_text};

/// Lists the addresses of RubyGems.org without their protocol, and gem.coop, which copies every public gem of it.
const RUBYGEMS_ADDRESSES: [&str; 4] = ["rubygems.org", "index.rubygems.org", "www.rubygems.org", "gem.coop"];

/// Lists the options and the blocks that name a Git repository.
const GIT_OPTIONS: [&str; 4] = ["git", "github", "gist", "bitbucket"];

/// Lists the options and the blocks that keep a gem from some machines.
const PLATFORM_OPTIONS: [&str; 3] = ["platforms", "platform", "install_if"];

/// Lists the options that name the groups of a gem.
const GROUP_OPTIONS: [&str; 2] = ["group", "groups"];

/// Limits the groups that one block or one gem names, and those of a gem together.
pub(super) const MAXIMUM_GROUPS: usize = 16;

/// Holds what a block, a condition or the options of one gem say.
#[derive(Debug, Default)]
pub(super) struct GemBlock {
    /// Marks the node of the block or the condition.
    pub node_id: usize,
    /// Lists the groups.
    pub groups: Vec<String>,
    /// Says where Bundler takes the gems from.
    pub gem_source: Option<GemSource>,
    /// Holds the repository's folder that the gems are in.
    pub gem_folder: Option<String>,
    /// Says whether a condition decides about the gems.
    pub is_conditional: bool,
    /// Names the variable of a loop over names.
    loop_variable: String,
    /// Lists the names that the loop goes over.
    loop_items: Vec<String>,
}

impl GemBlock {
    /// Starts a condition.
    pub(super) fn to_condition(condition_node: Node<'_>) -> Self {
        Self {
            node_id: condition_node.id(),
            is_conditional: true,
            ..Self::default()
        }
    }

    /// Reads a call with a block.
    pub(super) fn read(
        call_node: Node<'_>,
        method_name: &str,
        call_arguments: &CallArguments<'_, '_>,
        manifest_folder: &str,
        source_text: &str,
    ) -> Self {
        let first_value = call_arguments.values.first().copied();
        let mut gem_block = Self {
            node_id: call_node.id(),
            ..Self::default()
        };

        // read what the block says about its gems
        match method_name {
            "group" => {
                let group_nodes = call_arguments.values.iter().take(MAXIMUM_GROUPS);
                gem_block
                    .groups
                    .extend(group_nodes.filter_map(|group_node| to_literal_text(*group_node, source_text, None)));
            }
            "source" => gem_block.gem_source = Some(to_server_source(first_value, source_text)),

            // read the folder of the gems
            "path" => {
                gem_block.gem_source = Some(GemSource::Folder);
                gem_block.gem_folder = to_gem_folder(first_value, manifest_folder, source_text);
            }

            // read the names that a loop gives the gems
            "each" => {
                gem_block.loop_variable = to_loop_variable(call_node, source_text).unwrap_or_default().to_owned();
                gem_block.loop_items = to_field(call_node, RUBY_FIELDS.receiver)
                    .and_then(|list_node| list_literal_texts(list_node, source_text, None))
                    .unwrap_or_default();
            }
            _ if GIT_OPTIONS.contains(&method_name) => gem_block.gem_source = Some(GemSource::Git),
            _ => gem_block.is_conditional = PLATFORM_OPTIONS.contains(&method_name),
        }
        gem_block
    }

    /// Reads the options of one gem.
    pub(super) fn read_options(
        call_arguments: &CallArguments<'_, '_>,
        manifest_folder: &str,
        source_text: &str,
    ) -> Self {
        let mut gem_block = Self {
            groups: call_arguments.list_option_texts(&GROUP_OPTIONS),
            is_conditional: call_arguments.has_open_arguments
                || call_arguments.find_option_value(&PLATFORM_OPTIONS).is_some(),
            ..Self::default()
        };
        gem_block.groups.truncate(MAXIMUM_GROUPS);

        // take the source that the gem names itself
        if let Some(path_node) = call_arguments.find_option_value(&["path"]) {
            gem_block.gem_source = Some(GemSource::Folder);
            gem_block.gem_folder = to_gem_folder(Some(path_node), manifest_folder, source_text);

        // take a git address or another server
        } else if call_arguments.find_option_value(&GIT_OPTIONS).is_some() {
            gem_block.gem_source = Some(GemSource::Git);
        } else if let Some(server_node) = call_arguments.find_option_value(&["source"]) {
            gem_block.gem_source = Some(to_server_source(Some(server_node), source_text));
        }
        gem_block
    }

    /// Says whether the block is a loop over names.
    pub(super) fn has_loop_items(&self) -> bool {
        !self.loop_items.is_empty()
    }

    /// Lists the items of the loop.
    pub(super) fn list_loop_items(&self) -> impl Iterator<Item = LoopItem<'_>> {
        self.loop_items.iter().map(|loop_item| LoopItem {
            variable_name: &self.loop_variable,
            item_text: loop_item,
        })
    }
}

/// Returns the name that a loop gives each item of its list.
fn to_loop_variable<'source>(call_node: Node<'_>, source_text: &'source str) -> Option<&'source str> {
    let block_node = to_field(call_node, RUBY_FIELDS.block)?;
    let parameters_node =
        first_syntax_child(block_node).filter(|child_node| to_ruby_kind(*child_node) == RubyKind::Parameters)?;
    first_syntax_child(parameters_node).map(|name_node| to_text(name_node, source_text))
}

/// Returns the repository's folder that a path names.
fn to_gem_folder(path_node: Option<Node<'_>>, manifest_folder: &str, source_text: &str) -> Option<String> {
    let folder_text = to_literal_text(path_node?, source_text, None)?;
    join_path(manifest_folder, &folder_text)
}

/// Says which server an address names. An address that can change counts as another server.
pub(super) fn to_server_source(address_node: Option<Node<'_>>, source_text: &str) -> GemSource {
    let address_text = address_node
        .and_then(|address_node| to_literal_text(address_node, source_text, None))
        .unwrap_or_default();

    // a path after the host names another source, such as gem.coop's own groups of gems
    let address_host = address_text
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/');
    match RUBYGEMS_ADDRESSES.contains(&address_host) || address_text == "rubygems" {
        true => GemSource::RubyGems,
        false => GemSource::OtherServer,
    }
}

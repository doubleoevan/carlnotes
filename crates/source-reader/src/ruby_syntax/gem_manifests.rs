//! Reads the gems that a `Gemfile`, a `gems.rb` and a gemspec declare. The files are Ruby code, and the reader runs none
//! of it.

// the values that the code writes out, and the blocks and conditions around a gem
mod literal_values;
mod open_blocks;
pub(crate) mod podfile;

#[cfg(test)]
mod tests;

use tree_sitter::Node;

use crate::language::SyntaxLanguage;
use crate::read_result::gem_manifest::{GemManifest, GemRequirement, GemSource};
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};
use crate::ruby_syntax::gem_manifests::literal_values::{
    CallArguments, list_literal_texts, to_file_path, to_literal_text,
};
use crate::ruby_syntax::gem_manifests::open_blocks::{GemBlock, MAXIMUM_GROUPS, to_server_source};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::syntax_tree::{PARSE_TIME_LIMIT, SyntaxWalk, WalkStep, parse_source, to_line, to_text, to_tree};

/// Ends the name of a file that describes a gem.
const GEMSPEC_ENDING: &str = ".gemspec";

/// Names the group of the gems that only the work on a gem needs.
const DEVELOPMENT_GROUP: &str = "development";

/// Limits the gems of one file, because a loop can declare one for each of its names.
const MAXIMUM_GEMS: usize = 4096;

/// Limits the bytes in the rows of one file, because each gem of a loop repeats the texts around it.
const MAXIMUM_ROW_BYTES: usize = 1_000_000;

/// Limits the arguments with a requirement of one gem, and the requirements in each of them.
const MAXIMUM_REQUIREMENTS: usize = 8;

/// Limits the blocks that say something about a gem. The innermost ones count.
const MAXIMUM_READ_BLOCKS: usize = 32;

/// Says by a file's name whether it declares gems. A `gems.rb` below `lib` or `app/models` is code with a class `Gems`.
pub fn is_gem_manifest(file_path: &str) -> bool {
    match to_file_name(file_path) {
        "Gemfile" => true,
        "gems.rb" => !to_folder_chain(to_folder(file_path)).any(is_code_folder),
        file_name => file_name.ends_with(GEMSPEC_ENDING),
    }
}

/// Says whether Ruby code loads classes from a folder by its name: `lib` and each folder of `app`.
fn is_code_folder(folder_path: &str) -> bool {
    to_file_name(folder_path) == "lib" || to_file_name(to_folder(folder_path)) == "app"
}

/// Reads what a file declares. A file that the grammar cannot read in time declares nothing.
pub fn read_gem_manifest(manifest_path: &str, source_text: &str) -> GemManifest {
    let mut gem_reader = GemReader {
        source_text,
        gem_manifest: GemManifest {
            path: manifest_path.to_owned(),
            ..GemManifest::default()
        },
        server_sources: Vec::new(),
        open_blocks: Vec::new(),
        open_source_gems: Vec::new(),
        row_text_bytes: 0,
    };
    if let Ok(syntax_root) = parse_source(source_text, SyntaxLanguage::Ruby, PARSE_TIME_LIMIT) {
        gem_reader.read_tree(to_tree(&syntax_root).root_node());
    }
    gem_reader.into_manifest()
}

/// Reads the tree of one file.
struct GemReader<'source> {
    /// Holds the file's text.
    source_text: &'source str,
    /// Holds what the walk found.
    gem_manifest: GemManifest,
    /// Lists the servers that the file names for every gem.
    server_sources: Vec<GemSource>,
    /// Lists the blocks and the conditions around the walk's position.
    open_blocks: Vec<GemBlock>,
    /// Lists the indexes of the gems that come from a server that the file names for every gem.
    open_source_gems: Vec<usize>,
    /// Counts the bytes of the texts in the rows.
    row_text_bytes: usize,
}

impl GemReader<'_> {
    /// Reads each call and each setting of the file.
    fn read_tree(&mut self, root_node: Node<'_>) {
        for walk_step in SyntaxWalk::new(root_node) {
            match walk_step {
                WalkStep::Enter(syntax_node) => self.enter_node(syntax_node),

                // close the block or the condition that ends here
                WalkStep::Leave(syntax_node) => {
                    self.open_blocks
                        .pop_if(|open_block| open_block.node_id == syntax_node.id());
                }
            }
        }
    }

    /// Reads one node before the nodes inside it.
    fn enter_node(&mut self, syntax_node: Node<'_>) {
        match to_ruby_kind(syntax_node) {
            RubyKind::Call => self.read_call(syntax_node),
            RubyKind::Assignment => self.read_setting(syntax_node),

            // count a gem as conditional below a condition and in a method, which runs only if other code calls it
            RubyKind::If
            | RubyKind::IfModifier
            | RubyKind::Conditional
            | RubyKind::Case
            | RubyKind::Rescue
            | RubyKind::Method => self.open_blocks.push(GemBlock::to_condition(syntax_node)),
            _ => {}
        }
    }

    /// Reads a call that declares gems, a server or a block of gems.
    fn read_call(&mut self, call_node: Node<'_>) {
        let Some(method_node) = to_field(call_node, RUBY_FIELDS.method) else {
            return;
        };
        let has_receiver = to_field(call_node, RUBY_FIELDS.receiver).is_some();
        let has_block = to_field(call_node, RUBY_FIELDS.block).is_some();
        let call_arguments = CallArguments::read(call_node, self.source_text);

        // tell the calls apart by their names. only a gemspec and a loop call a method of an object
        match to_text(method_node, self.source_text) {
            "gem" if !has_receiver => self.add_gems(&call_arguments, call_node, &[]),
            "add_dependency" | "add_runtime_dependency" if has_receiver => {
                self.add_gems(&call_arguments, call_node, &[]);
            }
            "add_development_dependency" if has_receiver => {
                self.add_gems(&call_arguments, call_node, &[DEVELOPMENT_GROUP]);
            }
            "gemspec" if !has_receiver => self.add_gemspec_folder(&call_arguments),
            "eval_gemfile" | "instance_eval" if !has_receiver => self.add_evaluated_file(&call_arguments),
            "ruby" if !has_receiver => self.add_ruby_version(&call_arguments),
            "source" if !has_receiver && !has_block => {
                let server_source = to_server_source(call_arguments.values.first().copied(), self.source_text);
                self.server_sources.push(server_source);
            }

            // open a block for the gems inside it
            method_name if has_block => {
                let manifest_folder = to_folder(&self.gem_manifest.path);
                let gem_block = GemBlock::read(
                    call_node,
                    method_name,
                    &call_arguments,
                    manifest_folder,
                    self.source_text,
                );
                self.open_blocks.push(gem_block);
            }
            _ => {}
        }
    }

    /// Adds the gem that a call declares, or one for each name of the loop around the call.
    fn add_gems(&mut self, call_arguments: &CallArguments<'_, '_>, call_node: Node<'_>, method_groups: &[&str]) {
        let is_limit_reached = self.is_row_limit_reached();
        let name_and_requirements = call_arguments.values.split_first();
        let Some((name_node, requirement_nodes)) = name_and_requirements.filter(|_| !is_limit_reached) else {
            self.gem_manifest.has_unread_gems = true;
            return;
        };

        // join what the blocks around the call say, and find the innermost loop
        let gem_block = self.join_open_blocks(call_arguments, method_groups);
        let mut read_blocks = self.open_blocks.iter().rev().take(MAXIMUM_READ_BLOCKS);
        let loop_block = read_blocks.find(|open_block| open_block.has_loop_items());

        // read the call once, or once for each item of the innermost loop
        let single_read = std::iter::once(None).filter(|_| loop_block.is_none());
        let loop_items = loop_block.into_iter().flat_map(GemBlock::list_loop_items);
        for loop_item in single_read.chain(loop_items.map(Some)) {
            let gem_name = to_literal_text(*name_node, self.source_text, loop_item)
                .filter(|gem_name| !gem_name.is_empty() && !self.is_row_limit_reached());

            // leave out a gem whose name can change, and every gem past a limit
            let Some(gem_name) = gem_name else {
                self.gem_manifest.has_unread_gems = true;
                return;
            };

            // read the requirements on the version, which can be in a list. a requirement that can change or a list
            // that is too long makes the gem conditional
            let mut version_requirements = Vec::new();
            let mut has_open_requirement = false;
            for requirement_node in requirement_nodes.iter().take(MAXIMUM_REQUIREMENTS) {
                let requirement_texts = (requirement_node.named_child_count() <= MAXIMUM_REQUIREMENTS)
                    .then(|| list_literal_texts(*requirement_node, self.source_text, loop_item));
                match requirement_texts.flatten() {
                    Some(requirement_texts) => version_requirements.extend(requirement_texts),
                    None => has_open_requirement = true,
                }
            }

            // count the texts of the row
            let row_texts = version_requirements
                .iter()
                .chain(&gem_block.groups)
                .chain(&gem_block.gem_folder);
            self.row_text_bytes += gem_name.len() + row_texts.map(String::len).sum::<usize>();

            // leave the server of the whole file for the end, because the file can name it after the gem
            if gem_block.gem_source.is_none() {
                self.open_source_gems.push(self.gem_manifest.requires.len());
            }
            self.gem_manifest.requires.push(GemRequirement {
                gem_name,
                version_requirements,
                groups: gem_block.groups.clone(),
                source: gem_block.gem_source.unwrap_or_default(),
                folder: gem_block.gem_folder.clone(),
                is_conditional: gem_block.is_conditional || has_open_requirement,
                line: to_line(call_node),
            });
        }
    }

    /// Joins what the options of a call say about its gem with what the blocks around the call say. The options and the
    /// inner blocks decide first.
    fn join_open_blocks(&self, call_arguments: &CallArguments<'_, '_>, method_groups: &[&str]) -> GemBlock {
        let manifest_folder = to_folder(&self.gem_manifest.path);
        let mut joined_block = GemBlock::read_options(call_arguments, manifest_folder, self.source_text);
        let method_groups = method_groups.iter().map(|group_name| (*group_name).to_owned());
        joined_block.groups.extend(method_groups);

        // add the blocks from the inside out
        for open_block in self.open_blocks.iter().rev().take(MAXIMUM_READ_BLOCKS) {
            joined_block.groups.extend(open_block.groups.iter().cloned());
            joined_block.is_conditional |= open_block.is_conditional;
            joined_block.gem_source = joined_block.gem_source.or(open_block.gem_source);
            joined_block.gem_folder = joined_block.gem_folder.or_else(|| open_block.gem_folder.clone());
        }

        // keep the groups up to the limit
        joined_block.groups.truncate(MAXIMUM_GROUPS);
        joined_block
    }

    /// Says whether the rows of the file have reached a limit.
    fn is_row_limit_reached(&self) -> bool {
        self.gem_manifest.requires.len() >= MAXIMUM_GEMS || self.row_text_bytes >= MAXIMUM_ROW_BYTES
    }

    /// Adds the folder whose gemspec a `gemspec` line loads.
    fn add_gemspec_folder(&mut self, call_arguments: &CallArguments<'_, '_>) {
        let folder_text = call_arguments.find_option_text("path").unwrap_or_default();
        let gemspec_folder = join_path(to_folder(&self.gem_manifest.path), &folder_text);
        self.gem_manifest.gemspec_folders.extend(gemspec_folder);
    }

    /// Adds the file whose lines a call reads as the file's own.
    fn add_evaluated_file(&mut self, call_arguments: &CallArguments<'_, '_>) {
        let path_node = call_arguments.values.first();
        let written_path = path_node.and_then(|path_node| to_file_path(*path_node, self.source_text));
        let evaluated_path =
            written_path.and_then(|written_path| join_path(to_folder(&self.gem_manifest.path), &written_path));
        self.gem_manifest.has_unread_gems |= evaluated_path.is_none();
        self.gem_manifest.evaluated_paths.extend(evaluated_path);
    }

    /// Adds what a `ruby` line says: the versions, or the file that holds the version.
    fn add_ruby_version(&mut self, call_arguments: &CallArguments<'_, '_>) {
        for requirement_node in &call_arguments.values {
            let requirement_texts = list_literal_texts(*requirement_node, self.source_text, None);
            self.gem_manifest
                .ruby_requirements
                .extend(requirement_texts.unwrap_or_default());
        }

        // keep the first file that holds the version
        let version_path = call_arguments
            .find_option_text("file")
            .and_then(|file_text| join_path(to_folder(&self.gem_manifest.path), &file_text));
        self.gem_manifest.ruby_version_path = self.gem_manifest.ruby_version_path.take().or(version_path);
    }

    /// Reads a setting of a gemspec, such as `spec.name = "fleet"`.
    fn read_setting(&mut self, assignment_node: Node<'_>) {
        let setting_node = to_field(assignment_node, RUBY_FIELDS.left)
            .filter(|left_node| to_ruby_kind(*left_node) == RubyKind::Call)
            .and_then(|left_node| to_field(left_node, RUBY_FIELDS.method));
        let value_node = to_field(assignment_node, RUBY_FIELDS.right);
        let (Some(setting_node), Some(value_node)) = (setting_node, value_node) else {
            return;
        };

        match to_text(setting_node, self.source_text) {
            // keep the first name of the gem
            "name" if self.gem_manifest.path.ends_with(GEMSPEC_ENDING) => {
                let first_name = self.gem_manifest.gem_name.take();
                self.gem_manifest.gem_name = first_name.or_else(|| to_literal_text(value_node, self.source_text, None));
            }

            // keep the versions of Ruby that the gem runs on
            "required_ruby_version" => {
                let version_texts = list_literal_texts(value_node, self.source_text, None).unwrap_or_default();
                self.gem_manifest.ruby_requirements.extend(version_texts);
            }
            _ => {}
        }
    }

    /// Ends the read and gives each gem with no source of its own the only server that the file names.
    fn into_manifest(mut self) -> GemManifest {
        let mut server_sources = self.server_sources.into_iter();
        let first_source = server_sources.next();
        let has_one_server = server_sources.all(|server_source| Some(server_source) == first_source);
        let server_source = first_source.filter(|_| has_one_server).unwrap_or(GemSource::Unknown);

        // the gems that name no source come from that server
        for gem_index in self.open_source_gems {
            self.gem_manifest.requires[gem_index].source = server_source;
        }
        self.gem_manifest
    }
}

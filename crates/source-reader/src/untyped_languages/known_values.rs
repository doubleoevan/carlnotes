//! Reads what a value's text is before the program runs: a path of the repository, a web address or a short text.

use std::sync::Arc;

use crate::name_table::FactId;
use crate::repository_path::{join_path, to_folder, to_folder_chain};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{Expression, FileFacts};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};
use crate::untyped_languages::name_roles::FunctionResult;

/// Limits the values that one lookup reads. A value made of more counts as one that can change.
const MAXIMUM_READ_VALUES: usize = 256;

/// Lists the signs that end the host of a web address.
pub const HOST_ENDS: [char; 3] = ['/', '?', '#'];

/// Limits the bytes of a joined text. No path of a repository is longer.
const MAXIMUM_TEXT_BYTES: usize = 4096;

/// Says what is known about a value's text.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub enum KnownValue {
    /// Marks a value that can change or that the link cannot read.
    #[default]
    Unknown,
    /// Marks a value with a constant or a property that the index has not read yet.
    Pending,
    /// Marks a fixed value whose text the link does not know.
    Constant,
    /// Holds a short known text.
    Text(Arc<str>),
    /// Holds a path from the root of the repository. It can end with a slash.
    Path(Arc<str>),
    /// Marks a web address.
    Address {
        /// Says whether the address names its host before any value that can change.
        has_fixed_host: bool,
        /// Says whether the whole address is fixed.
        is_fixed_address: bool,
        /// Says whether the address ends after the name of a whole host, as `https://api.example.com` does.
        ends_with_host: bool,
    },
}

impl KnownValue {
    /// Says whether no part of the value can change.
    pub fn is_fixed(&self) -> bool {
        match self {
            Self::Unknown | Self::Pending => false,
            Self::Constant | Self::Text(_) | Self::Path(_) => true,
            Self::Address { is_fixed_address, .. } => *is_fixed_address,
        }
    }

    /// Returns the value that stands for two values of which the program takes one.
    pub fn join_choices(self, other_value: Self) -> Self {
        if self == other_value {
            return self;
        }
        match (&self, &other_value) {
            (Self::Pending, _) | (_, Self::Pending) => Self::Pending,
            (
                Self::Address {
                    has_fixed_host,
                    ends_with_host,
                    ..
                },
                Self::Address {
                    has_fixed_host: has_fixed_other_host,
                    ends_with_host: ends_with_other_host,
                    ..
                },
            ) => Self::Address {
                has_fixed_host: *has_fixed_host && *has_fixed_other_host,
                is_fixed_address: self.is_fixed() && other_value.is_fixed(),
                ends_with_host: *ends_with_host && *ends_with_other_host,
            },
            _ if self.is_fixed() && other_value.is_fixed() => Self::Constant,
            _ => Self::Unknown,
        }
    }
}

/// Reads the values of one file.
pub struct KnownValueReader<'link, 'read> {
    /// Holds every declaration of the read.
    pub link_index: &'link LinkIndex<'read>,
    /// Holds the file.
    pub linked_file: LinkedFile<'read>,
    /// Holds the file's facts.
    pub file_facts: &'link FileFacts,
    /// Counts the values that the current lookup can still read.
    remaining_values: usize,
}

impl<'link, 'read> KnownValueReader<'link, 'read> {
    /// Starts a reader for a file.
    pub fn new(
        link_index: &'link LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &'link FileFacts,
    ) -> Self {
        Self {
            link_index,
            linked_file,
            file_facts,
            remaining_values: 0,
        }
    }

    /// Reads a value.
    pub fn read_known_value(&mut self, expression_id: FactId) -> KnownValue {
        self.remaining_values = MAXIMUM_READ_VALUES;
        self.read_value(expression_id)
    }

    /// Reads a value or a part of one. The limit of read values also limits the depth.
    fn read_value(&mut self, expression_id: FactId) -> KnownValue {
        let Some(remaining_values) = self.remaining_values.checked_sub(1) else {
            return KnownValue::Unknown;
        };
        self.remaining_values = remaining_values;

        // read the texts, the folders and the constants
        match self.file_facts.expression(expression_id) {
            Expression::Constant => KnownValue::Constant,
            Expression::Text(text_id) => KnownValue::Text(Arc::from(self.link_index.name_table.text(text_id))),
            Expression::OwnFolder => KnownValue::Path(Arc::from(to_folder(self.linked_file.path))),
            Expression::OwnPath => KnownValue::Path(Arc::from(self.linked_file.path)),
            Expression::Address {
                address_text,
                has_fixed_host,
            } => match self.read_value(address_text) {
                KnownValue::Pending => KnownValue::Pending,
                known_value => KnownValue::Address {
                    has_fixed_host,
                    is_fixed_address: known_value.is_fixed(),
                    ends_with_host: matches!(
                        &known_value,
                        KnownValue::Text(known_text) if ends_with_host_name(known_text)
                    ),
                },
            },
            Expression::ConstantName {
                constant_name,
                namespace_name,
            } => self.link_index.linked_language.find_constant(
                self.link_index,
                self.linked_file.project_id,
                constant_name,
                namespace_name,
            ),
            Expression::ClassConstant {
                class_value,
                constant_name,
            } => self.read_class_constant(class_value, constant_name),

            // count a property only if the class never changes it
            Expression::Property {
                object_value,
                property_name,
            } => {
                let class_id = self.find_named_class(object_value).to_project();
                let linked_property =
                    class_id.and_then(|type_id| self.link_index.find_property(type_id, property_name));
                match linked_property.map(|linked_property| linked_property.has_fixed_value) {
                    Some(None) => KnownValue::Pending,
                    Some(Some(true)) => KnownValue::Constant,
                    _ => KnownValue::Unknown,
                }
            }

            // read the values that a value is made of
            Expression::Query { query_text, .. } => self.read_fixed_parts([query_text]),
            Expression::Element(list_value)
            | Expression::ItemOf(list_value)
            | Expression::KeyOf(list_value)
            | Expression::Spread(list_value) => self.read_fixed_parts([list_value]),
            Expression::Array(value_list) => self.read_array(value_list),
            Expression::AppendedList {
                earlier_list,
                added_item,
            } => self.read_fixed_parts([earlier_list, added_item]),
            Expression::NamedArgument { argument_value, .. } => self.read_value(argument_value),

            // keep the host of an address that a call got, because the call can only add to its end
            Expression::ChangedVariable { earlier_value, .. } => match self.read_value(earlier_value) {
                KnownValue::Address { has_fixed_host, .. } => KnownValue::Address {
                    has_fixed_host,
                    is_fixed_address: false,
                    ends_with_host: false,
                },
                KnownValue::Pending => KnownValue::Pending,
                _ => KnownValue::Unknown,
            },
            Expression::Joined(value_list) => self.read_joined_text(value_list),
            Expression::Choice(value_list) => self.read_choice(value_list),
            Expression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => self.read_function_result(function_name, argument_list),
            _ => KnownValue::Unknown,
        }
    }

    /// Reads a value that is fixed if each of its parts is.
    fn read_fixed_parts(&mut self, joined_values: impl IntoIterator<Item = FactId>) -> KnownValue {
        let mut part_values = joined_values
            .into_iter()
            .map(|joined_value| self.read_value(joined_value));
        match part_values.find(|part_value| !part_value.is_fixed()) {
            None => KnownValue::Constant,
            Some(KnownValue::Pending) => KnownValue::Pending,
            Some(_) => KnownValue::Unknown,
        }
    }

    /// Reads the values of an array. The keys do not count, because an item with no key has the unknown value there.
    fn read_array(&mut self, value_list: FactId) -> KnownValue {
        let (item_pairs, _) = self.file_facts.list_values(value_list).as_chunks::<2>();
        self.read_fixed_parts(item_pairs.iter().map(|[_, item_value]| *item_value))
    }

    /// Reads a value that is one of several.
    fn read_choice(&mut self, value_list: FactId) -> KnownValue {
        let choice_values = self.file_facts.list_values(value_list);
        let mut read_choices = choice_values.iter().map(|choice_value| self.read_value(*choice_value));
        let first_value = read_choices.next().unwrap_or_default();
        read_choices.fold(first_value, KnownValue::join_choices)
    }

    /// Joins the parts of a text. A path and an address go on after their first part.
    fn read_joined_text(&mut self, value_list: FactId) -> KnownValue {
        let mut part_values = Vec::new();
        for text_part in self.file_facts.list_values(value_list) {
            let is_past_limit = self.remaining_values == 0;
            part_values.push(self.read_value(*text_part));

            // stop at the first part past the limit, which counts as one that can change and stands for the others
            if is_past_limit {
                break;
            }
        }
        if part_values.contains(&KnownValue::Pending) {
            return KnownValue::Pending;
        }

        // close the host of an address that a constant holds if the next part starts with a sign that ends one
        let has_fixed_parts = part_values.iter().all(KnownValue::is_fixed);
        if let Some(first_value @ KnownValue::Address { has_fixed_host, .. }) = part_values.first() {
            let is_host_closed = first_value.is_fixed()
                && matches!(part_values.get(1), Some(KnownValue::Text(known_text)) if known_text.starts_with(HOST_ENDS));
            return KnownValue::Address {
                has_fixed_host: *has_fixed_host || is_host_closed,
                is_fixed_address: has_fixed_parts,
                ends_with_host: false,
            };
        }

        // join the texts if each one is known, up to the limit
        let mut joined_text = String::new();
        for part_value in &part_values {
            match part_value {
                KnownValue::Text(known_text) | KnownValue::Path(known_text)
                    if joined_text.len() + known_text.len() <= MAXIMUM_TEXT_BYTES =>
                {
                    joined_text.push_str(known_text);
                }
                _ if has_fixed_parts => return KnownValue::Constant,
                _ => return KnownValue::Unknown,
            }
        }
        match part_values.first() {
            Some(KnownValue::Path(_)) => KnownValue::Path(Arc::from(joined_text)),
            _ => KnownValue::Text(Arc::from(joined_text)),
        }
    }

    /// Reads a constant of a class.
    fn read_class_constant(&self, class_value: FactId, constant_name: FactId) -> KnownValue {
        let class_constant = self
            .find_named_class(class_value)
            .to_project()
            .and_then(|type_id| self.link_index.find_class_constant(type_id, constant_name));
        class_constant.map_or(KnownValue::Unknown, |class_constant| class_constant.value.clone())
    }

    /// Finds the class that a value names.
    fn find_named_class(&self, expression_id: FactId) -> TypeRef {
        self.link_index
            .find_named_class(self.linked_file, self.file_facts.expression(expression_id))
    }

    /// Reads the folder or the path that a function returns.
    fn read_function_result(&mut self, function_name: FactId, argument_list: FactId) -> KnownValue {
        let name_key = self.link_index.name_key(function_name);
        let link_index = self.link_index;
        let Some(function_roles) = link_index.linked_rules.function_roles(name_key) else {
            return KnownValue::Unknown;
        };
        let mut argument_values = self.file_facts.list_values(argument_list).iter().copied();
        match &function_roles.result {
            // read `base_path('routes')` as a folder below the project's own one
            FunctionResult::ProjectFolder(folder_name) => {
                let project_folder = link_index.linked_projects.root_folder(self.linked_file.project_id);
                let base_folder = join_path(project_folder, folder_name).unwrap_or_default();
                self.read_inner_path(Some(&base_folder), argument_values.next())
            }

            // read `get_theme_file_path('inc/menu.php')` as a file of the theme around the file
            FunctionResult::ThemeFolder => self.read_inner_path(self.find_theme_folder(), argument_values.next()),

            // read `trailingslashit($folder)` as the same path with a slash at its end
            FunctionResult::SamePath(path_end) => {
                match argument_values
                    .next()
                    .map(|argument_value| self.read_value(argument_value))
                {
                    Some(KnownValue::Path(given_path)) => {
                        KnownValue::Path(Arc::from(format!("{}{path_end}", given_path.trim_end_matches('/'))))
                    }
                    Some(KnownValue::Text(_)) => KnownValue::Constant,
                    other_value => other_value.unwrap_or_default(),
                }
            }

            // go up two folders for `dirname(__DIR__, 2)`
            FunctionResult::FileFolder(folder_end) => {
                let given_path = match argument_values
                    .next()
                    .map(|argument_value| self.read_value(argument_value))
                {
                    Some(KnownValue::Path(given_path)) => given_path,
                    Some(KnownValue::Pending) => return KnownValue::Pending,
                    _ => return KnownValue::Unknown,
                };
                let level_count = match argument_values
                    .next()
                    .map(|argument_value| self.read_value(argument_value))
                {
                    None => Some(1),
                    Some(KnownValue::Text(level_text)) => level_text.parse().ok(),
                    Some(_) => None,
                };
                let outer_folder = level_count.and_then(|level_count| to_upper_folder(&given_path, level_count));
                outer_folder.map_or(KnownValue::Unknown, |outer_folder| {
                    KnownValue::Path(Arc::from(format!("{outer_folder}{folder_end}")))
                })
            }
            _ => KnownValue::Unknown,
        }
    }

    /// Reads a path inside a folder. A path with no known text, or in a folder that the read does not hold, names no
    /// file.
    fn read_inner_path(&mut self, outer_folder: Option<&str>, path_argument: Option<FactId>) -> KnownValue {
        let inner_value = path_argument.map(|path_argument| self.read_value(path_argument));
        match (outer_folder, inner_value) {
            (Some(outer_folder), None) => KnownValue::Path(Arc::from(format!("{outer_folder}/"))),
            (Some(outer_folder), Some(KnownValue::Text(inner_path))) => {
                KnownValue::Path(Arc::from(format!("{outer_folder}/{inner_path}")))
            }
            (_, Some(KnownValue::Pending)) => KnownValue::Pending,
            (_, inner_value) if inner_value.as_ref().is_none_or(KnownValue::is_fixed) => KnownValue::Constant,
            _ => KnownValue::Unknown,
        }
    }

    /// Finds the folder of the theme that holds the file. Each theme has one file of a known name in its own folder.
    fn find_theme_folder(&self) -> Option<&'read str> {
        let theme_file_name = self.link_index.language_data.theme_file_name?;
        to_folder_chain(to_folder(self.linked_file.path)).find(|parent_folder| {
            let theme_path = join_path(parent_folder, theme_file_name);
            theme_path.is_some_and(|theme_path| self.link_index.find_path(&theme_path).is_some())
        })
    }
}

/// Says whether an address ends after the name or the port of a whole host, as `https://api.example.com` does. The
/// start of a name, such as `https://api.` and `https://files-`, can go on with any other host.
pub fn ends_with_host_name(address_text: &str) -> bool {
    let host_text = address_text.split_once("://").map_or("", |(_, host_text)| host_text);
    host_text.contains(['.', ':'])
        && host_text.ends_with(|last_letter: char| last_letter.is_ascii_alphanumeric())
        && !host_text.contains(HOST_ENDS)
}

/// Returns the folder some levels above a path, or nothing if the path leaves the repository.
fn to_upper_folder(given_path: &str, level_count: usize) -> Option<&str> {
    let mut outer_folder = given_path.trim_end_matches('/');
    for _ in 0..level_count {
        if outer_folder.is_empty() {
            return None;
        }

        // go up one level
        outer_folder = to_folder(outer_folder);
    }
    Some(outer_folder)
}

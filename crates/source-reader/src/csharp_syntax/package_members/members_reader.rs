//! Reads the members of the types in NuGet packages from the lines of the package tables.

use crate::csharp_syntax::LOOP_NAME;
use crate::csharp_syntax::package_members::listed_values::{
    EVERY_ARGUMENT, ListedType, ListedValue, to_argument_position,
};
use crate::csharp_syntax::package_members::{ExtensionValue, PackageMembers};
use crate::csharp_syntax::package_tables::RepositoryPackages;
use crate::csharp_syntax::package_types::{to_full_name_text, to_namespace};
use crate::csharp_syntax::project_names::{PACKAGE_METHOD_NAME, ProjectNames};
use crate::name_table::{FactId, NO_FACT, NameTable};
use crate::typed_languages::facts::{ARRAY_TYPE_NAME, LambdaParameterPosition};

/// Starts the line of a namespace. Its types and its extension methods follow.
const NAMESPACE_LINE: &str = "namespace";

/// Starts the line of a type. The types that it extends follow, then the interfaces and the types of .NET that an
/// extension method can extend.
const TYPE_LINE: &str = "type";

/// Starts the line of the extension methods of one type, which follows. Nothing follows for the methods of every type.
const EXTENDED_TYPE_LINE: &str = "extends";

/// Starts the line of members that yield a value of one type.
const RETURNING_MEMBERS_LINE: &str = "returns";

/// Starts the line of members that yield nothing from a package.
const PLAIN_MEMBERS_LINE: &str = "has";

/// Starts the line of members that take a lambda. The index of its parameter and the number of its parameters follow,
/// as in `gives1/2`.
const LAMBDA_LINE_START: &str = "gives";

/// Stands before the index of the lambda among the arguments, as in `gives1/1@2`. A line without an index tells what
/// the lambda gets at every index.
const ARGUMENT_INDEX_MARK: char = '@';

/// Stands between that index and the name of the parameter there, as in `gives1/1@2:configure`.
const ARGUMENT_NAME_MARK: char = ':';

/// Stands before the type of a task's result.
const TASK_MARK: char = '~';

/// Stands before the type of a list's items.
const LIST_MARK: char = '*';

/// Stands between a type and its first type argument.
const ARGUMENT_MARK: char = '<';

/// Stands before the own name of a type of .NET. No package ships such a type.
const PLATFORM_MARK: char = ':';

/// Stands before an interface that a class implements beside the types that it extends.
const INTERFACE_MARK: char = '&';

/// Stands before the number of a type's parameters.
const PARAMETER_COUNT_MARK: char = '`';

/// Starts the namespaces of .NET. Some packages put their extension methods into them.
const PLATFORM_NAMESPACE: &str = "System";

/// Names the first type parameter of the type that declares a member.
const TYPE_PARAMETER_TEXT: &str = "!0";

/// Names the first type parameter of a method.
const METHOD_PARAMETER_TEXT: &str = "!!0";

/// Says what the lines after a line of the table belong to.
#[derive(Clone, Copy)]
enum LineOwner {
    /// Belongs to a type by its full name.
    Type(FactId),
    /// Belongs to the extension methods of a type.
    Extensions(ListedValue),
}

/// Reads the table line by line.
struct TableReader<'read> {
    /// Holds the names of the read.
    name_table: &'read mut NameTable,
    /// Holds the names that a using can bring in.
    project_names: &'read mut ProjectNames,
    /// Collects the members.
    package_members: PackageMembers,
    /// Names the package of the lines, or nothing for one that no use can count for.
    package_name: FactId,
    /// Names the namespace of the lines.
    namespace_text: String,
    /// Marks that namespace.
    namespace: FactId,
    /// Says what the next lines belong to.
    line_owner: LineOwner,
}

impl PackageMembers {
    /// Reads the members of the packages that a repository can have.
    pub fn read(
        name_table: &mut NameTable,
        project_names: &mut ProjectNames,
        repository_packages: &RepositoryPackages<'_>,
    ) -> Self {
        let loop_name = Some(name_table.intern(LOOP_NAME));
        let mut table_reader = TableReader {
            name_table,
            project_names,
            package_members: Self {
                loop_name,
                ..Self::default()
            },
            package_name: NO_FACT,
            namespace_text: String::new(),
            namespace: NO_FACT,
            line_owner: LineOwner::Type(NO_FACT),
        };
        for listed_package in repository_packages.list_packages() {
            let is_wanted_package = repository_packages.is_wanted_package(listed_package);
            table_reader.package_name = if is_wanted_package {
                table_reader.name_table.intern(listed_package.name)
            } else {
                NO_FACT
            };

            // each line belongs to the type or to the extended type above it
            for table_line in listed_package.unpack_members().lines() {
                table_reader.read_line(table_line);
            }
        }
        table_reader.package_members
    }
}

impl TableReader<'_> {
    /// Reads a line of a package.
    fn read_line(&mut self, table_line: &str) {
        let (line_kind, line_text) = table_line.split_once('\t').unwrap_or((table_line, ""));
        match line_kind {
            NAMESPACE_LINE => {
                line_text.clone_into(&mut self.namespace_text);
                self.namespace = to_namespace(self.name_table, line_text);
            }
            TYPE_LINE => self.line_owner = LineOwner::Type(self.add_type(line_text)),
            EXTENDED_TYPE_LINE => self.line_owner = LineOwner::Extensions(self.read_value(line_text)),
            PLAIN_MEMBERS_LINE => self.add_members(None, "", line_text),
            RETURNING_MEMBERS_LINE => {
                if let Some((value_text, member_names_text)) = line_text.split_once('\t') {
                    self.add_members(None, value_text, member_names_text);
                }
            }
            // any other line says what a member gives to a lambda
            _ => {
                if let Some(position_text) = line_kind.strip_prefix(LAMBDA_LINE_START) {
                    self.add_lambda_line(position_text, line_text);
                }
            }
        }
    }

    /// Adds the members of a line that take a lambda. A call finds the lambda by its index or by the parameter's name.
    fn add_lambda_line(&mut self, position_text: &str, line_text: &str) {
        let (position_text, argument_name) = match position_text.split_once(ARGUMENT_NAME_MARK) {
            Some((position_text, argument_text)) => (position_text, self.name_table.find(argument_text)),
            None => (position_text, None),
        };
        let parameter_position = read_parameter_position(position_text);
        let Some((parameter_position, (value_text, member_names_text))) =
            parameter_position.zip(line_text.split_once('\t'))
        else {
            return;
        };
        self.add_members(Some(parameter_position), value_text, member_names_text);

        // a call can also write the name of the parameter before the lambda
        if let Some(argument_name) = argument_name {
            let named_position = to_argument_position(parameter_position, argument_name);
            self.add_members(Some(named_position), value_text, member_names_text);
        }
    }

    /// Adds a type with the types that it extends. A nested type is a member of the type around it too. Returns the
    /// full name.
    fn add_type(&mut self, line_text: &str) -> FactId {
        let mut type_texts = line_text.split('\t');
        let own_text = type_texts.next().unwrap_or_default();
        let full_name_text = to_full_name_text(&self.namespace_text, own_text);
        let full_name = self.name_table.intern(&full_name_text);
        // a type that moved between two packages stands in both, and the package that has it now comes first
        if !self.package_members.base_types.contains_key(&full_name) {
            let mut base_types = Vec::new();
            for base_text in type_texts {
                let other_text = base_text.strip_prefix([PLATFORM_MARK, INTERFACE_MARK]);
                let base_type = self.read_value(other_text.unwrap_or(base_text));

                // keep an interface and a type of .NET by their names alone
                if other_text.is_none() {
                    base_types.push(base_type);
                } else if let ListedType::Named(other_name) = base_type.value_type {
                    let other_types = self.package_members.other_types.entry(full_name);
                    other_types.or_default().push(other_name);
                }
            }

            // an entry without a base type says that the type has none
            self.package_members.base_types.insert(full_name, base_types);
        }

        // the types table lists only the outer type, and it keeps no name that nothing asks for
        if let Some((outer_text, inner_text)) = own_text.rsplit_once('.') {
            let outer_name = self
                .name_table
                .intern(&to_full_name_text(&self.namespace_text, outer_text));
            let nested_type = ListedValue {
                is_type_name: true,
                ..self.read_value(&full_name_text)
            };

            // add no name that no file writes
            if let Some(inner_name) = self.name_table.find(to_text_without_parameter_count(inner_text)) {
                let member_key = (outer_name, inner_name);
                self.package_members.member_values.insert(member_key, Some(nested_type));
            }
        }
        full_name
    }

    /// Adds the members of one line whose names the files write.
    fn add_members(
        &mut self,
        parameter_position: Option<LambdaParameterPosition>,
        value_text: &str,
        member_names_text: &str,
    ) {
        // read the value only for a line with such a name
        let mut listed_value = None;
        for member_text in member_names_text.split(' ') {
            if let Some(member_name) = self.name_table.find(member_text) {
                let listed_value = *listed_value.get_or_insert_with(|| self.read_value(value_text));
                self.add_member_value(member_name, parameter_position, listed_value);
            }
        }
    }

    /// Adds what a member yields or gives a lambda. The first line of a member counts.
    fn add_member_value(
        &mut self,
        member_name: FactId,
        parameter_position: Option<LambdaParameterPosition>,
        listed_value: ListedValue,
    ) {
        let package_members = &mut self.package_members;
        match (self.line_owner, parameter_position) {
            // a line that says nothing about the value leaves its place to a later one
            (LineOwner::Type(type_name), None) => {
                let known_value = (listed_value.value_type != ListedType::Unknown).then_some(listed_value);
                let member_value = package_members
                    .member_values
                    .entry((type_name, member_name))
                    .or_default();
                *member_value = member_value.or(known_value);
            }
            // a member can take several lambdas
            (LineOwner::Type(type_name), Some(parameter_position)) => {
                let lambda_key = (type_name, member_name, parameter_position);
                package_members.lambda_values.entry(lambda_key).or_insert(listed_value);
            }
            // several packages can have an extension method of one name
            (LineOwner::Extensions(extended_value), parameter_position) => {
                let extension_key = (self.namespace, member_name);
                self.project_names
                    .add_package_name(self.name_table, extension_key, PACKAGE_METHOD_NAME);
                let extension_values = package_members.extension_values.entry(extension_key).or_default();
                extension_values.push(ExtensionValue {
                    extended_value,
                    parameter_position,
                    listed_value,
                    package_name: self.package_name,
                    is_in_platform_namespace: self.namespace_text.split('.').next() == Some(PLATFORM_NAMESPACE),
                });
            }
        }
    }

    /// Reads the type of a value.
    fn read_value(&mut self, value_text: &str) -> ListedValue {
        let (is_task, value_text) = match value_text.strip_prefix(TASK_MARK) {
            Some(task_result_text) => (true, task_result_text),
            None => (false, value_text),
        };
        let (is_list, value_text) = match value_text.strip_prefix(LIST_MARK) {
            Some(item_text) => (true, item_text),
            None => (false, value_text),
        };
        let (type_text, argument_text) = value_text.split_once(ARGUMENT_MARK).unwrap_or((value_text, ""));

        // an array has no number in its name, and its elements have one type
        let is_array = type_text.strip_prefix(PLATFORM_MARK) == Some(ARRAY_TYPE_NAME);
        let parameter_count_text = type_text
            .rsplit_once(PARAMETER_COUNT_MARK)
            .map_or("", |(_, parameter_count_text)| parameter_count_text);
        ListedValue {
            value_type: self.read_type(type_text),
            argument_type: self.read_type(argument_text),
            parameter_count: parameter_count_text.parse().unwrap_or(u8::from(is_array)),
            is_list,
            is_task,
            is_type_name: false,
        }
    }

    /// Reads the name of a type. A name that starts with a dot goes on from the namespace.
    fn read_type(&mut self, type_text: &str) -> ListedType {
        match type_text {
            "" => ListedType::Unknown,
            TYPE_PARAMETER_TEXT => ListedType::TypeParameter,
            METHOD_PARAMETER_TEXT => ListedType::MethodParameter,
            _ => ListedType::Named(match type_text.strip_prefix('.') {
                Some(own_text) => self
                    .name_table
                    .intern(&to_full_name_text(&self.namespace_text, own_text)),
                None => self
                    .name_table
                    .intern(type_text.strip_prefix(PLATFORM_MARK).unwrap_or(type_text)),
            }),
        }
    }
}

/// Reads the index of a lambda's parameter, the number of its parameters and the index of the lambda among the
/// arguments, such as `1/2` or `1/2@3`.
fn read_parameter_position(position_text: &str) -> Option<LambdaParameterPosition> {
    let (position_text, argument_text) = position_text
        .split_once(ARGUMENT_INDEX_MARK)
        .unwrap_or((position_text, ""));
    let (position_text, parameter_count_text) = position_text.split_once('/')?;

    // a line without a number counts for every argument
    let earlier_argument_count = if argument_text.is_empty() {
        EVERY_ARGUMENT
    } else {
        argument_text.parse::<u8>().ok()?.checked_sub(1)?
    };
    Some(LambdaParameterPosition {
        earlier_argument_count,
        argument_name: NO_FACT,
        earlier_parameter_count: position_text.parse::<u8>().ok()?.checked_sub(1)?,
        parameter_count: parameter_count_text.parse().ok()?,
    })
}

/// Returns the name of a type without the number of its parameters.
fn to_text_without_parameter_count(own_text: &str) -> &str {
    own_text
        .split_once(PARAMETER_COUNT_MARK)
        .map_or(own_text, |(text_without_parameter_count, _)| {
            text_without_parameter_count
        })
}

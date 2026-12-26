//! Says what differs between the languages that share the link.

use std::borrow::Cow;
use std::fmt::Debug;

use crate::language::SyntaxLanguage;
use crate::name_table::FactId;
use crate::read_result::PackageEcosystem;
use crate::repository_map::linked_results::PackageUse;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{FileFacts, ParameterKey};
use crate::untyped_languages::file_links::{FileLinks, RenderedTemplate};
use crate::untyped_languages::known_values::KnownValue;
use crate::untyped_languages::link_index::{ClassLink, LinkIndex, LinkedFile, LinkedProperty};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::passed_rows::PassedRow;
use crate::untyped_languages::rule_files::PageOutput;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::ValueType;
use crate::untyped_languages::value_typing::FileTyping;

/// Holds what every step of the link reads about a language.
#[derive(Debug)]
pub struct LanguageData {
    /// Names the language in the text of a candidate.
    pub language_name: &'static str,
    /// Names the grammar that reads the source files of the language.
    pub syntax_language: SyntaxLanguage,
    /// Names the registry of the language's packages.
    pub package_ecosystem: PackageEcosystem,
    /// Says whether the language takes a name in any letter case as the same name.
    pub ignores_letter_case: bool,
    /// Stands between the parts of a full name.
    pub name_separator: &'static str,
    /// Stands between a class and the name of a member that the code calls on the class.
    pub class_member_sign: &'static str,
    /// Stands between an object and the name of its member.
    pub object_member_sign: &'static str,
    /// Stands between a class whose code runs on a queue and the type that says so.
    pub worker_type_sign: &'static str,
    /// Starts the name of a base class that a framework gives each project, as `Application` does in `ApplicationJob`,
    /// if the language has such a framework.
    pub base_class_start: Option<&'static str>,
    /// Stand around the name of an attribute.
    pub attribute_signs: [&'static str; 2],
    /// Names the member in which a serializer holds its row.
    pub row_property: &'static str,
    /// Starts the names of the methods that add a condition to a query, if the language builds such names.
    pub condition_start: Option<&'static str>,
    /// Starts the names of the finders that a framework builds from the columns of a model, as `find_by_email`, if the
    /// language has such names. The name without the last `_` is the listed method that does the same.
    pub column_finder_start: Option<&'static str>,
    /// Names the file that marks the folder of a theme, if a framework of the language has themes.
    pub theme_file_name: Option<&'static str>,
    /// Says whether a template can call code of the project, so that the link reads its calls before its rows.
    pub has_calling_templates: bool,
    /// Starts the names of the variables that a template shares with each template that it renders, if the language has
    /// such names.
    pub shared_variable_start: Option<char>,
    /// Says whether a candidate names the function that passes its rows. One check reads the rows of one function then.
    pub has_named_senders: bool,
    /// Says whether the label of an argument is the key of a list, as in `includes(items: :product)`.
    pub has_label_keys: bool,
    /// Says whether the language has a type for enums. In another language, a method that returns a fixed list stands for
    /// one.
    pub has_enum_types: bool,
    /// Says whether an object of a model passes the methods of a query on to a new one, as `$order->find($id)` does.
    pub has_querying_rows: bool,
    /// Says whether a loop and an index read the rows of a query with no call that runs it, as with ActiveRecord.
    pub has_query_items: bool,
    /// Says whether a query keeps its rows after the first read, so that a loop after the query runs it once. The limit
    /// of such a query belongs where the code builds it.
    pub keeps_query_rows: bool,
    /// Says whether a library gives the closure of a call an object that goes on with the call, as
    /// `Net::HTTP.start(host) { |http| http.get(path) }` does.
    pub has_block_chains: bool,
    /// Says whether code in a class calls a function on the object around it, as `render :show` does in a controller.
    pub has_implicit_object: bool,
    /// Lists the methods that return an object with the functions of the templates, as `helpers.link_to` uses one.
    pub helper_objects: &'static [&'static str],
    /// Says whether the Security checks follow a text through the methods of the project, through blocks and through
    /// calls that change it in place.
    pub follows_built_texts: bool,
    /// Says whether a file can declare a type with the names of the outer types in front of its own, as
    /// `class Admin::Report` does.
    pub has_compact_type_names: bool,
}

/// Holds a value that the code leaves to its templates.
#[derive(Clone, Copy, Debug)]
pub struct TemplateValue {
    /// Names the variable that a template reads.
    pub variable_name: FactId,
    /// Marks the value at the end of the function.
    pub last_value: FactId,
}

impl LanguageData {
    /// Returns the key by which the link compares a name. A language that ignores the letter case compares its names in
    /// lower case.
    pub fn to_name_key<'name>(&self, written_name: &'name str) -> Cow<'name, str> {
        if self.ignores_letter_case && written_name.bytes().any(|name_byte| name_byte.is_ascii_uppercase()) {
            Cow::Owned(written_name.to_ascii_lowercase())
        } else {
            Cow::Borrowed(written_name)
        }
    }
}

/// Holds the rules of one language that the shared link asks for.
pub trait LinkedLanguage: Debug {
    /// Returns what every step of the link reads about the language.
    fn language_data(&self) -> &'static LanguageData;

    /// Returns the language with the same declarations for another thread.
    fn share_language(&self) -> Box<dyn LinkedLanguage + Send + '_>;

    /// Keeps what a file declares beside its types and members. The index holds those already.
    fn add_declarations<'read>(
        &self,
        link_index: &mut LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &FileFacts,
    );

    /// Finds what the kept declarations name once every file is added. Calls `resolve_types` of the index as soon as
    /// the names of the types can be found.
    fn resolve_declared_names(&self, link_index: &mut LinkIndex<'_>);

    /// Finds what the name of a class stands for in a project from the namespace around the code. A language whose names
    /// are full ones needs no namespace.
    fn find_class<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        project_id: u32,
        class_name: FactId,
        namespace_name: FactId,
    ) -> ClassLink<'read>;

    /// Finds the class that a type extends, implements or uses by the written name.
    fn find_ancestor(&self, link_index: &LinkIndex<'_>, type_id: u32, ancestor_name: FactId) -> TypeRef;

    /// Lists the functions that a call with no object can reach from a file and from the namespace around the call.
    fn list_called_functions(
        &self,
        link_index: &LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        function_name: FactId,
        namespace_name: FactId,
    ) -> Vec<u32>;

    /// Returns the roles of a class that no file of the read declares.
    fn outside_class_roles(&self, link_index: &LinkIndex<'_>, class_name: FactId) -> ClassRoles {
        link_index.linked_rules.class_roles(link_index.name_key(class_name))
    }

    /// Returns the roles that the code of a file has by the file's path.
    fn path_roles(&self, _file_path: &str) -> ClassRoles {
        ClassRoles::default()
    }

    /// Says whether a listed method of a query runs none, because a column of the row already has its result.
    fn reads_counted_column(&self, _file_typing: &FileTyping<'_, '_>, _used_operation: &UsedOperation) -> bool {
        false
    }

    /// Says whether a column with the name of a key holds one, and no text that someone chose. The model is missing if no
    /// one knows whose row it is.
    fn is_key_column(
        &self,
        _link_index: &LinkIndex<'_>,
        _project_id: u32,
        _model_id: Option<u32>,
        _column_name: FactId,
    ) -> bool {
        true
    }

    /// Returns the property that a call of a method reads, if a class of the language has such a method for a property.
    fn find_read_property(
        &self,
        link_index: &LinkIndex<'_>,
        type_id: u32,
        method_name: FactId,
    ) -> Option<LinkedProperty> {
        let variable_name = self.find_read_variable(link_index, type_id, method_name)?;
        link_index.find_property(type_id, variable_name)
    }

    /// Finds the variable of an object behind a method that only returns it, as the one of `attr_reader :total` does.
    fn find_read_variable(&self, _link_index: &LinkIndex<'_>, _type_id: u32, _method_name: FactId) -> Option<FactId> {
        None
    }

    /// Says whether a project uses a release of a package before the given one. An unknown release counts as a new one.
    fn is_package_below(&self, _linked_file: LinkedFile<'_>, _package_name: &str, _release_numbers: &[u32]) -> bool {
        false
    }

    /// Says what the framework around a file does with a value that the file shows.
    fn page_output(&self, _file_typing: &FileTyping<'_, '_>) -> PageOutput {
        PageOutput::Escaped
    }

    /// Says whether a method of the project runs the block that it gets once for each element of a list.
    fn repeats_block(&self, _function_id: u32) -> bool {
        false
    }

    /// Types a call with no object that reaches no declared function, if the language has a rule for its name.
    fn type_undeclared_function(&self, _file_typing: &FileTyping<'_, '_>, _function_name: FactId) -> Option<ValueType> {
        None
    }

    /// Types what a function returns or a property holds by its name, if the code shows no type for it.
    fn type_value_by_name(&self, _file_typing: &FileTyping<'_, '_>, _value_name: FactId) -> Option<ValueType> {
        None
    }

    /// Types a parameter of a function of the file by what its class gets from a framework.
    fn type_parameter(
        &self,
        _file_typing: &FileTyping<'_, '_>,
        _function_index: FactId,
        _parameter_key: ParameterKey,
    ) -> ValueType {
        ValueType::UNKNOWN
    }

    /// Finds the value of a constant with no class from the namespace around the code.
    fn find_constant(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        constant_name: FactId,
        namespace_name: FactId,
    ) -> KnownValue;

    /// Types a constant by its name and by the namespace around the code.
    fn type_constant(
        &self,
        _file_typing: &FileTyping<'_, '_>,
        _constant_name: FactId,
        _namespace_name: FactId,
    ) -> ValueType {
        ValueType::UNKNOWN
    }

    /// Finds the class whose rows a class of the project reads as a query, as a repository of a package does.
    fn find_queried_class(&self, _link_index: &LinkIndex<'_>, _type_id: u32) -> TypeRef {
        TypeRef::NONE
    }

    /// Types a call of a method and keeps the function of the read that it reaches.
    fn type_call(
        &self,
        file_typing: &mut FileTyping<'_, '_>,
        call_id: FactId,
        object_value: FactId,
        written_name: FactId,
        argument_list: FactId,
    ) -> ValueType;

    /// Types a property of an object.
    fn type_property(&self, file_typing: &FileTyping<'_, '_>, object_value: FactId, property_name: FactId)
    -> ValueType;

    /// Adds the links that only the language has, such as its imports, its routes and the templates that a file renders.
    fn add_file_links<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
        file_links: &mut FileLinks<'link>,
    );

    /// Lists the rows that an operation passes by its arguments to a serializer or to a method.
    fn list_argument_rows(&self, file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> Vec<PassedRow>;

    /// Lists the arguments whose rows a call reads itself, as `json.books @books, :id` does. A block of the call gets
    /// each of the rows.
    fn list_read_arguments(&self, _file_typing: &FileTyping<'_, '_>, _call_value: FactId) -> Vec<FactId> {
        Vec::new()
    }

    /// Lists the calls that a call of a class body makes for each row of a serializer, as `attributes :id, :title` does.
    /// The code writes them as arguments of the call.
    fn list_serialized_members(&self, _file_typing: &FileTyping<'_, '_>, _call_value: FactId) -> Vec<FactId> {
        Vec::new()
    }

    /// Types what a call of a class body gives to its block first, if the class is a serializer that gets rows.
    fn type_block_row(&self, _file_typing: &FileTyping<'_, '_>, _call_value: FactId) -> Option<ValueType> {
        None
    }

    /// Lists the templates that a file renders with the rows that it gets itself.
    fn list_rendered_templates<'link>(
        &self,
        _file_typing: &FileTyping<'link, '_>,
        _used_operations: &[UsedOperation],
    ) -> Vec<RenderedTemplate<'link>> {
        Vec::new()
    }

    /// Lists what the functions of a file leave to a template at their end.
    fn list_template_values(&self, _file_typing: &FileTyping<'_, '_>) -> Vec<TemplateValue> {
        Vec::new()
    }

    /// Lists the uses of packages in a file.
    fn list_package_uses<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
    ) -> Vec<PackageUse<'link>>;

    /// Says whether a file is a template by its path and its language. The link reads such a file with the rows that
    /// others pass to it.
    fn is_template(&self, file_path: &str, language_name: &str) -> bool;
}

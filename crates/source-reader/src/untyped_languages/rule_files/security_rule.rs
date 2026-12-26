//! Holds the rule file of the Security checks as its lists of names.

use serde::Deserialize;

use crate::linked_checks::TypeOperations;

/// Holds the Security checks.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SecurityRule {
    /// Lists the checks.
    pub checks: Vec<SecurityCheckRule>,
}

/// Lists calls of functions and of methods.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CallsRule {
    /// Lists the functions.
    #[serde(default)]
    pub functions: Vec<String>,
    /// Lists the methods that count on any object.
    #[serde(default)]
    pub methods: Vec<String>,
    /// Lists the methods of a type and the constructions.
    #[serde(default)]
    pub operations: Vec<TypeOperations>,
    /// Lists the types of which every method counts.
    #[serde(default)]
    pub types: Vec<String>,
    /// Lists the starts of the names of functions, for a group of functions such as `number_to_currency`.
    #[serde(default)]
    pub function_starts: Vec<String>,
    /// Lists the ends of the names of functions that a framework builds, as Rails does with `rentals_path` for a route.
    #[serde(default)]
    pub function_ends: Vec<String>,
}

/// Names a package and the release from which a call of it is safe.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PackageReleaseRule {
    /// Names the package.
    pub package: String,
    /// Holds the numbers of the release.
    pub release: Vec<u32>,
}

/// Holds one check.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SecurityCheckRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the calls whose result is safe for this check alone.
    #[serde(default)]
    pub escaping_calls: CallsRule,
    /// Lists the calls that have the name of such an escape and escape a value for something else, as `Regexp.escape` does
    /// for a query.
    #[serde(default)]
    pub other_escaping_calls: CallsRule,
    /// Lists the functions that undo such an escape and no other one.
    #[serde(default)]
    pub decoding_functions: Vec<String>,
    /// Lists the arguments that the check reads.
    pub checked_arguments: Vec<CheckedArgumentRule>,
    /// Says whether the check reads the text of a query in the arguments of any other call.
    #[serde(default)]
    pub should_read_query_texts: bool,
    /// Lists the words in the name of a call that escapes a value.
    #[serde(default)]
    pub escaping_name_words: Vec<String>,
    /// Lists the words in the name of a property or a call that names a table.
    #[serde(default)]
    pub safe_name_words: Vec<String>,
}

/// Names one argument of some calls, or their object, and the value that is unsafe there.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckedArgumentRule {
    /// Counts the arguments before the checked one, if that one has no label. With no count, only a label names it.
    pub argument_index: Option<usize>,
    /// Says whether the check reads the arguments after that one too, as in `select('id', "#{name} AS title")`.
    #[serde(default)]
    pub reads_later_arguments: bool,
    /// Lists the labels that name the argument.
    #[serde(default)]
    pub labels: Vec<String>,
    /// Says whether the check reads the object of the call and no argument.
    #[serde(default)]
    pub reads_object: bool,
    /// Says whether the check reads what the block of the call returns and no argument.
    #[serde(default)]
    pub reads_block: bool,
    /// Says whether a call with a second argument is safe, as `run('ls', $name)` is, which starts no shell.
    #[serde(default)]
    pub is_only_argument: bool,
    /// Says whether only a call that starts at the class itself counts, as `Net::HTTP.get(address)` does. The method of
    /// an object can have the same name and get something else.
    #[serde(default)]
    pub is_class_call: bool,
    /// Says which value counts.
    #[serde(default)]
    pub unsafe_value: UnsafeValue,
    /// Names the option whose value counts alone. The argument before the value names it, or the argument is an array
    /// with the option as a key.
    pub option_name: Option<String>,
    /// Names the option that makes a call safe unless it is `true` or one of the unsafe values.
    pub safe_option: Option<String>,
    /// Lists the values of that option that leave a call unsafe.
    #[serde(default)]
    pub unsafe_option_values: Vec<String>,
    /// Names the option without which a call is safe. One that is `true` counts as none.
    pub needed_option: Option<String>,
    /// Names the option that holds the content type of a response. Only a page counts.
    pub type_option: Option<String>,
    /// Names the release of a package before which the calls count.
    pub below_release: Option<PackageReleaseRule>,
    /// Says how the framework around the calls has to treat a shown value. Without it, the calls count everywhere.
    pub page_output: Option<PageOutput>,
    /// Lists the functions.
    #[serde(default)]
    pub functions: Vec<String>,
    /// Lists the methods that count on any object.
    #[serde(default)]
    pub methods: Vec<String>,
    /// Lists the methods of a type and the constructions.
    #[serde(default)]
    pub operations: Vec<TypeOperations>,
    /// Lists the methods of any query.
    #[serde(default)]
    pub query_methods: Vec<String>,
    /// Lists the methods of a query for rows of an entity.
    #[serde(default)]
    pub entity_query_methods: Vec<String>,
}

/// Says what the framework around some code does with a value that the code shows.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum PageOutput {
    /// Marks code that shows no page, such as the template of a text.
    None,
    /// Marks a framework that escapes each value unless the code marks it as safe.
    Escaped,
    /// Marks a framework that shows each value as it is.
    Raw,
}

/// Says which value of an argument is unsafe.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum UnsafeValue {
    /// Counts any value that can change.
    #[default]
    Changing,
    /// Counts a text that can change and no list of arguments.
    Command,
    /// Counts a text that the code builds from a value that can change. An array and an object bind their values.
    BuiltText,
    /// Counts the same text and each such text in an array that has no key beside it.
    BuiltTexts,
    /// Counts a value that can change, alone or as the first item of a list, which binds its later items.
    Statement,
    /// Counts the same only if the value is a text that the code builds or that the request gives. A hash binds its
    /// values.
    QueryText,
    /// Counts such a text only as the first item of a list.
    ListedQueryText,
    /// Counts a value of the request, such as `$_GET['name']` or `$request->input('name')`.
    Request,
    /// Counts the same value and one that a row of the database holds.
    Stored,
    /// Counts a value that can change and is no web address.
    Path,
    /// Counts a path that the request or a row names, and one that the code builds if a part after its folder can
    /// change.
    BuiltPath,
    /// Counts an address whose host can change. An address that joins another one counts only if the request or a row
    /// holds it, because most of them are paths.
    Host,
    /// Counts a path that can change and holds a value of the request or of a row.
    StoredPath,
    /// Counts a web address whose host can change and no other value.
    AddressHost,
    /// Counts an address whose host the request or a row of the database holds.
    StoredHost,
}

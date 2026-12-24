//! Reads the types that PHP code and its doc comments write, such as `?Order`, `Order[]` and `Collection<int, Order>`.

use crate::php_syntax::facts::{DeclaredType, FactId, NO_FACT};
use crate::php_syntax::written_names::to_last_part;

/// Lists the types that hold a number or a truth value.
const NUMBER_TYPES: [&str; 12] = [
    "int",
    "integer",
    "float",
    "double",
    "bool",
    "boolean",
    "true",
    "false",
    "positive-int",
    "negative-int",
    "non-negative-int",
    "non-positive-int",
];

/// Lists the types that name no class.
const NON_CLASS_TYPES: [&str; 13] = [
    "string", "mixed", "array", "iterable", "callable", "object", "resource", "void", "never", "scalar", "list",
    "numeric", "parent",
];

/// Lists the words for the class that the declaration is read on.
const OWN_TYPES: [&str; 3] = ["self", "static", "$this"];

/// Lists the starts of Eloquent's relation classes. The first type in their brackets is the related model.
const RELATION_STARTS: [&str; 4] = ["Has", "Belongs", "Morph", "Relation"];

/// Limits the types inside a type that the reader follows, such as a list of lists.
const MAXIMUM_TYPE_DEPTH: usize = 4;

/// Turns a class name that the type writes into the index of its full name.
type ToClassId<'call, 'source> = &'call mut dyn FnMut(&'source str) -> FactId;

/// Reads a type. The caller turns a written class name into a full one.
pub(super) fn read_type<'source>(type_text: &'source str, to_class_id: ToClassId<'_, 'source>) -> DeclaredType {
    read_union(type_text, to_class_id, 0)
}

/// Reads a type that can have alternatives. A null beside a type changes nothing.
fn read_union<'source>(
    type_text: &'source str,
    to_class_id: ToClassId<'_, 'source>,
    type_depth: usize,
) -> DeclaredType {
    if type_depth > MAXIMUM_TYPE_DEPTH {
        return DeclaredType::NONE;
    }

    // read each alternative except null
    let mut declared_types = Vec::new();
    for union_part in split_outside_brackets(type_text, '|') {
        let union_part = union_part.trim().trim_start_matches('?');
        if !union_part.eq_ignore_ascii_case("null") && !union_part.is_empty() {
            declared_types.push(read_single_type(union_part, to_class_id, type_depth));
        }
    }

    // return a single type as it is, no matter how often the code writes it
    let Some((first_type, other_types)) = declared_types.split_first() else {
        return DeclaredType::NONE;
    };
    if other_types.iter().all(|other_type| other_type == first_type) {
        return *first_type;
    }

    // take the first element that the alternatives name, as in `Collection|Order[]`
    let element_names = declared_types
        .iter()
        .map(|declared_type| declared_type.element_class_name);
    let element_class_name = find_first_name(element_names);

    // take the first class of a value, because it has one of them. lists of the same elements can have several classes,
    // and then none counts
    let class_names = declared_types.iter().map(|declared_type| declared_type.class_name);
    let class_name = if declared_types.contains(&DeclaredType::NONE) {
        NO_FACT
    } else if element_class_name == NO_FACT {
        find_first_name(class_names)
    } else {
        find_only_name(class_names)
    };

    // count a union as a number only if every alternative is one
    DeclaredType {
        class_name,
        element_class_name,
        is_number: declared_types.iter().all(|declared_type| declared_type.is_number),
        ..DeclaredType::NONE
    }
}

/// Returns the first name of a list, or none if the list has no name.
fn find_first_name(mut type_names: impl Iterator<Item = FactId>) -> FactId {
    type_names.find(|type_name| *type_name != NO_FACT).unwrap_or(NO_FACT)
}

/// Returns the one name of a list, or none if the list has no name or several.
fn find_only_name(type_names: impl Iterator<Item = FactId>) -> FactId {
    let mut known_names = type_names.filter(|type_name| *type_name != NO_FACT);
    let first_name = known_names.next().unwrap_or(NO_FACT);

    // return no name if there is a second one
    if known_names.all(|type_name| type_name == first_name) {
        first_name
    } else {
        NO_FACT
    }
}

/// Reads a type with no alternative.
fn read_single_type<'source>(
    type_text: &'source str,
    to_class_id: ToClassId<'_, 'source>,
    type_depth: usize,
) -> DeclaredType {
    let to_list_type = |element_type: DeclaredType| DeclaredType {
        element_class_name: element_type.class_name,
        ..DeclaredType::NONE
    };

    // take the first class of a value such as `Order&Countable`, which has both
    let type_text = split_outside_brackets(type_text, '&')
        .next()
        .unwrap_or(type_text)
        .trim_end();

    // read the types in brackets of their own, as in `(Order&Countable)|null`
    let inner_text = type_text
        .strip_prefix('(')
        .and_then(|inner_text| inner_text.strip_suffix(')'));
    if let Some(inner_text) = inner_text {
        return read_union(inner_text, to_class_id, type_depth + 1);
    }

    // read a list such as `Order[]`
    if let Some(element_text) = type_text.strip_suffix("[]") {
        let element_text = element_text.trim_start_matches('(').trim_end_matches(')');
        return to_list_type(read_union(element_text, to_class_id, type_depth + 1));
    }

    // read a type with other types in its brackets
    if let Some((base_text, inner_text)) = type_text.split_once('<') {
        let base_type = read_plain_type(base_text, to_class_id);
        if base_type.is_number || base_text.eq_ignore_ascii_case("class-string") {
            return base_type;
        }

        // read the inner types. the last one is the element, and the first one is the related model of a relation
        let inner_text = inner_text.trim_end().strip_suffix('>').unwrap_or(inner_text);
        let mut inner_types = split_outside_brackets(inner_text, ',');
        let base_name = to_last_part(base_text);
        let is_relation = RELATION_STARTS
            .iter()
            .any(|relation_start| base_name.starts_with(relation_start));

        // take one of them
        let element_text = if is_relation {
            inner_types.next()
        } else {
            inner_types.last()
        };

        // keep the class of the element beside the class around it
        let element_type = read_union(element_text.unwrap_or_default(), to_class_id, type_depth + 1);
        return DeclaredType {
            element_class_name: element_type.class_name,
            ..base_type
        };
    }
    read_plain_type(type_text, to_class_id)
}

/// Reads a type that is one word.
fn read_plain_type<'source>(type_text: &'source str, to_class_id: ToClassId<'_, 'source>) -> DeclaredType {
    let is_one_of_types = |type_names: &[&str]| {
        type_names
            .iter()
            .any(|type_name| type_text.eq_ignore_ascii_case(type_name))
    };
    if is_one_of_types(&NUMBER_TYPES) {
        return DeclaredType {
            is_number: true,
            ..DeclaredType::NONE
        };
    }
    if is_one_of_types(&OWN_TYPES) {
        return DeclaredType {
            is_own_class: true,
            ..DeclaredType::NONE
        };
    }

    // leave out a word with any other mark, such as `array-key` or `array{id: int}`, which is no class
    let is_name_byte =
        |name_byte: u8| name_byte.is_ascii_alphanumeric() || b"_\\".contains(&name_byte) || !name_byte.is_ascii();
    let is_class_name =
        !type_text.is_empty() && type_text.bytes().all(is_name_byte) && !is_one_of_types(&NON_CLASS_TYPES);

    // return the class that the type names, if it names one
    DeclaredType {
        class_name: if is_class_name {
            to_class_id(type_text)
        } else {
            NO_FACT
        },
        ..DeclaredType::NONE
    }
}

/// Splits a type at each mark that sits outside its brackets.
fn split_outside_brackets(type_text: &str, type_separator: char) -> impl Iterator<Item = &str> {
    let mut open_brackets = 0;
    type_text.split(move |type_character| {
        open_brackets = count_open_brackets(open_brackets, type_character);
        type_character == type_separator && open_brackets == 0
    })
}

/// Returns how many brackets of a type are open after one more character.
pub(super) fn count_open_brackets(open_brackets: usize, type_character: char) -> usize {
    match type_character {
        '<' | '(' | '{' => open_brackets + 1,
        '>' | ')' | '}' => open_brackets.saturating_sub(1),
        _ => open_brackets,
    }
}

/// Joins the type of a declaration with the one of its comment. The comment adds the element, and a class only if the
/// declaration names none.
pub(super) fn join_types(written_type: DeclaredType, doc_comment_type: DeclaredType) -> DeclaredType {
    if written_type.is_none() || doc_comment_type.is_none() {
        return if written_type.is_none() {
            doc_comment_type
        } else {
            written_type
        };
    }

    // take the element from a comment such as `Order[]` beside `Collection`, which names nothing else
    DeclaredType {
        class_name: if written_type.class_name == NO_FACT && !written_type.is_own_class {
            doc_comment_type.class_name
        } else {
            written_type.class_name
        },
        element_class_name: doc_comment_type.element_class_name,
        ..written_type
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::name_table::NameTable;

    /// Reads a type and writes it as its class, its element and its marks.
    fn describe_type(type_text: &str) -> String {
        let mut name_table = NameTable::default();
        let declared_type = read_type(type_text, &mut |class_name| name_table.intern(class_name));

        // write the class, the element and the marks that are set
        let type_marks = [
            (declared_type.is_number, " number"),
            (declared_type.is_own_class, " own"),
        ];
        let mark_text: String = type_marks
            .iter()
            .filter(|(is_mark_set, _)| *is_mark_set)
            .map(|(_, type_mark)| *type_mark)
            .collect();
        format!(
            "{} of {}{mark_text}",
            name_table.text(declared_type.class_name),
            name_table.text(declared_type.element_class_name)
        )
    }

    #[test]
    fn reads_the_types_that_name_a_class() {
        for (type_text, type_description) in [
            ("Order", "Order of "),
            ("?Order", "Order of "),
            ("Order|null", "Order of "),
            ("\\App\\Models\\Order", "\\App\\Models\\Order of "),
            ("Order[]", " of Order"),
            ("?Order[]", " of Order"),
            ("(Order|null)[]", " of Order"),
            ("array<int, Order>", " of Order"),
            ("list<Order>", " of Order"),
            ("iterable<string, Order>", " of Order"),
            ("Collection<int, Order>", "Collection of Order"),
            ("Collection|Order[]", "Collection of Order"),
            ("Collection<int, Order>|null", "Collection of Order"),
            ("Collection<int, Order>|LengthAwarePaginator<Order>", " of Order"),
            ("HasMany<Item, $this>", "HasMany of Item"),
            ("BelongsTo<Customer, Order>", "BelongsTo of Customer"),
            ("Order|Invoice", "Order of "),
            ("Collection<int, Order|Invoice>", "Collection of Order"),
            ("Order&Countable", "Order of "),
            ("(Order & Countable)|null", "Order of "),
            ("Collection<int, Order>&Countable", "Collection of Order"),
        ] {
            assert_eq!(describe_type(type_text), type_description, "{type_text}");
        }
    }

    #[test]
    fn reads_no_class_from_other_types() {
        for (type_text, type_description) in [
            ("int", " of  number"),
            ("?float", " of  number"),
            ("int|float|null", " of  number"),
            ("int<0, max>", " of  number"),
            ("static", " of  own"),
            ("$this", " of  own"),
            ("string", " of "),
            ("int|string", " of "),
            ("Order|string", " of "),
            ("array{id: int, order: Order}", " of "),
            ("class-string<Order>", " of "),
            ("array-key", " of "),
            ("null", " of "),
            ("", " of "),
        ] {
            assert_eq!(describe_type(type_text), type_description, "{type_text}");
        }
    }

    #[test]
    fn ends_at_the_limit_of_nested_types() {
        let deep_text = format!("{}Order{}", "array<".repeat(5000), ">".repeat(5000));
        assert_eq!(describe_type(&deep_text), " of ");
    }
}

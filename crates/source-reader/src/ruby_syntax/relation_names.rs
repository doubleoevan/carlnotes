//! Finds the class that a relation is named after, as Rails does, and the names that Rails makes of a class.

/// Separates the modules around a constant.
pub const MODULE_SEPARATOR: &str = "::";

/// Lists the words whose singular has another ending. A longer word can end with one of them.
const IRREGULAR_WORDS: [(&str, &str); 18] = [
    ("aliases", "alias"),
    ("analyses", "analysis"),
    ("buses", "bus"),
    ("children", "child"),
    ("criteria", "criterium"),
    ("data", "datum"),
    ("databases", "database"),
    ("bases", "basis"),
    ("indices", "index"),
    ("media", "medium"),
    ("men", "man"),
    ("movies", "movie"),
    ("news", "news"),
    ("people", "person"),
    ("quizzes", "quiz"),
    ("series", "series"),
    ("species", "species"),
    ("statuses", "status"),
];

/// Lists the endings of a singular that takes `es` in its plural.
const LONG_PLURAL_ENDINGS: [&str; 4] = ["ch", "sh", "ss", "x"];

/// Says how many rows a relation has.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RelationSize {
    /// Marks a relation with one row, whose name is a singular.
    One,
    /// Marks a relation with a list of rows, whose name is a plural.
    Many,
}

/// Returns the name of the class that Rails looks for behind a relation, as `RentalItem` for `rental_items`.
pub fn to_class_name(relation_name: &str, relation_size: RelationSize) -> String {
    let singular_name = match relation_size {
        RelationSize::One => relation_name.to_owned(),
        RelationSize::Many => to_singular(relation_name),
    };

    // join the words with a capital letter each
    let mut class_name = String::with_capacity(singular_name.len());
    for name_word in singular_name.split('_') {
        let mut word_characters = name_word.chars();
        class_name.extend(
            word_characters
                .next()
                .map(|first_letter| first_letter.to_ascii_uppercase()),
        );
        class_name.push_str(word_characters.as_str());
    }
    class_name
}

/// Returns the singular of a name's last word.
fn to_singular(plural_name: &str) -> String {
    for (irregular_plural, singular_word) in IRREGULAR_WORDS {
        if let Some(name_start) = plural_name.strip_suffix(irregular_plural) {
            return format!("{name_start}{singular_word}");
        }
    }

    // turn `categories` into `category`
    if let Some(name_start) = plural_name.strip_suffix("ies") {
        return format!("{name_start}y");
    }

    // take off `es` only after the endings that need it, as in `boxes`
    let short_name = plural_name.strip_suffix("es").unwrap_or_default();
    if LONG_PLURAL_ENDINGS
        .iter()
        .any(|singular_ending| short_name.ends_with(singular_ending))
    {
        return short_name.to_owned();
    }

    // take off the `s` of any other plural
    let has_plain_plural = !plural_name.ends_with("ss");
    plural_name
        .strip_suffix('s')
        .filter(|_| has_plain_plural)
        .unwrap_or(plural_name)
        .to_owned()
}

/// Says whether a name is a plural, as the one of a relation with many rows.
pub fn is_plural_name(relation_name: &str) -> bool {
    let has_irregular_end = IRREGULAR_WORDS
        .iter()
        .any(|(irregular_plural, _)| relation_name.ends_with(irregular_plural));
    has_irregular_end || to_plural(relation_name) == relation_name
}

/// Returns the plural of a name's last word, as Rails names the controller of `resource :profile`.
pub fn to_plural(singular_name: &str) -> String {
    for (irregular_plural, singular_word) in IRREGULAR_WORDS {
        if let Some(name_start) = singular_name.strip_suffix(singular_word) {
            return format!("{name_start}{irregular_plural}");
        }
    }

    // write `ies` only after a consonant, as in `categories` but not in `days`
    if let Some(name_start) = singular_name.strip_suffix('y')
        && !name_start.ends_with(['a', 'e', 'i', 'o', 'u'])
    {
        return format!("{name_start}ies");
    }

    // add the ending that the last letters need
    let mut long_endings = LONG_PLURAL_ENDINGS.iter();
    let plural_ending = match long_endings.any(|singular_ending| singular_name.ends_with(singular_ending)) {
        true => "es",
        false if singular_name.ends_with('s') => "",
        false => "s",
    };
    format!("{singular_name}{plural_ending}")
}

/// Returns the name of a class in the form of a method name: `admin_user` for `Admin::User` and `csv_file` for `CSVFile`.
pub fn to_snake_case(class_name: &str) -> String {
    let mut snake_name = String::with_capacity(class_name.len() + 4);
    for name_part in class_name.split(MODULE_SEPARATOR) {
        let mut name_letters = name_part.chars().peekable();
        let mut last_letter = (!snake_name.is_empty()).then_some('_');
        while let Some(name_letter) = name_letters.next() {
            // start a new word at a capital letter after a small one, and at the last capital letter before a small one
            let starts_word = name_letter.is_ascii_uppercase()
                && last_letter.is_some_and(|last_letter| {
                    !last_letter.is_ascii_uppercase() || name_letters.peek().is_some_and(char::is_ascii_lowercase)
                });
            if starts_word {
                snake_name.push('_');
            }

            // add the letter itself
            last_letter = Some(name_letter);
            snake_name.push(name_letter.to_ascii_lowercase());
        }
    }
    snake_name
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_a_class_after_each_kind_of_plural() {
        let relation_names = [
            ("bikes", "Bike"),
            ("rental_items", "RentalItem"),
            ("categories", "Category"),
            ("boxes", "Box"),
            ("branches", "Branch"),
            ("addresses", "Address"),
            ("statuses", "Status"),
            ("purchases", "Purchase"),
            ("phases", "Phase"),
            ("databases", "Database"),
            ("people", "Person"),
            ("salesmen", "Salesman"),
            ("child_children", "ChildChild"),
            ("news", "News"),
            ("series", "Series"),
            ("access", "Access"),
        ];
        for (relation_name, class_name) in relation_names {
            assert_eq!(to_class_name(relation_name, RelationSize::Many), class_name);
        }
    }

    #[test]
    fn names_a_method_after_a_class() {
        let method_names = [
            ("RentalItem", "rental_item"),
            ("Admin::User", "admin_user"),
            ("CSVFile", "csv_file"),
            ("Oauth2Token", "oauth2_token"),
            ("API", "api"),
        ];
        for (class_name, method_name) in method_names {
            assert_eq!(to_snake_case(class_name), method_name);
        }
    }

    #[test]
    fn names_the_controller_of_a_single_resource() {
        let resource_names = [
            ("profile", "profiles"),
            ("day", "days"),
            ("company", "companies"),
            ("billing_address", "billing_addresses"),
            ("person", "people"),
            ("status", "statuses"),
            ("settings", "settings"),
        ];
        for (resource_name, plural_name) in resource_names {
            assert_eq!(to_plural(resource_name), plural_name);
        }
    }

    #[test]
    fn keeps_the_name_of_a_relation_with_one_row() {
        assert_eq!(to_class_name("customer", RelationSize::One), "Customer");
        assert_eq!(to_class_name("pickup_address", RelationSize::One), "PickupAddress");
    }
}

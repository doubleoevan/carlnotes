//! Names the getter of a field and the field of a getter by the bean convention.

/// Starts the name of the method that reads a field of the same name.
const GETTER_PREFIX: &str = "get";

/// Returns the name of the method that reads a field by the bean convention, such as `getItems` for `items`.
pub fn to_getter_name(field_name: &str) -> String {
    let mut field_characters = field_name.chars();
    let first_character: String = field_characters
        .next()
        .map_or_else(String::new, |character| character.to_uppercase().collect());
    format!("{GETTER_PREFIX}{first_character}{}", field_characters.as_str())
}

/// Returns the name of the field that a getter reads by the bean convention, such as `items` for `getItems`.
pub fn to_field_name(getter_name: &str) -> Option<String> {
    // take the name after the prefix. it starts with a capital letter
    let property_name = getter_name.strip_prefix(GETTER_PREFIX)?;
    let mut property_characters = property_name.chars();
    let first_character = property_characters
        .next()
        .filter(|character| character.is_uppercase())?;

    // start the field's name with the small letter
    let first_lowercase: String = first_character.to_lowercase().collect();
    Some(format!("{first_lowercase}{}", property_characters.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_a_getter_to_its_field_by_bean_name() {
        assert_eq!(to_getter_name("items"), "getItems");
        assert_eq!(to_field_name("getItems").as_deref(), Some("items"));
        assert_eq!(to_field_name("getaway"), None);
        assert_eq!(to_field_name("items"), None);
        assert_eq!(to_field_name("get"), None);
    }
}

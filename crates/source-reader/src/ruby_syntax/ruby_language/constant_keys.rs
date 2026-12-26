//! Builds the keys by which a constant is compared with the paths of files.

use std::hash::{DefaultHasher, Hasher};

pub(super) use crate::ruby_syntax::relation_names::MODULE_SEPARATOR;

/// Joins a module and a constant to the constant's full name. A constant of the whole program has no module.
pub(super) fn join_constant(module_name: &str, constant_name: &str) -> String {
    if module_name.is_empty() {
        constant_name.to_owned()
    } else {
        format!("{module_name}{MODULE_SEPARATOR}{constant_name}")
    }
}

/// Builds the key that a constant shares with the path of its file. `InvoiceTotals` and `invoice_totals` have one key,
/// and so do `HTMLReport` and `html_report`.
#[derive(Clone, Debug, Default)]
pub(super) struct PathKey {
    /// Reads the letters of the path in lower case with no underscore.
    letter_hasher: DefaultHasher,
}

impl PathKey {
    /// Starts with every part of a constant.
    pub(super) fn new(constant_name: &str) -> Self {
        let mut path_key = Self::default();

        // a name such as `::Rental` starts with an empty part
        for constant_part in constant_name
            .split(MODULE_SEPARATOR)
            .filter(|constant_part| !constant_part.is_empty())
        {
            path_key.add_name_part(constant_part);
        }
        path_key
    }

    /// Adds the name of a folder, of a file or of one part of a constant.
    pub(super) fn add_name_part(&mut self, part_name: &str) {
        let part_letters = part_name.bytes().filter(|part_letter| *part_letter != b'_');
        let part_letters: Vec<u8> = part_letters
            .map(|part_letter| part_letter.to_ascii_lowercase())
            .collect();
        self.letter_hasher.write_u8(b'/');
        self.letter_hasher.write(&part_letters);
    }

    /// Returns the key of the parts so far.
    pub(super) fn to_key(&self) -> u64 {
        self.letter_hasher.finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_a_constant_and_its_path_one_key() {
        for (constant_name, path_parts) in [
            ("Billing::InvoiceTotals", ["billing", "invoice_totals"]),
            ("API::HTMLReport", ["api", "html_report"]),
            ("V1::OAuth2Token", ["v1", "oauth2_token"]),
        ] {
            let mut path_key = PathKey::default();
            for path_part in path_parts {
                path_key.add_name_part(path_part);
            }
            assert_eq!(
                PathKey::new(constant_name).to_key(),
                path_key.to_key(),
                "{constant_name}"
            );
        }

        // expect the modules to stay apart
        assert_ne!(
            PathKey::new("Billing::Invoice").to_key(),
            PathKey::new("BillingInvoice").to_key()
        );
    }
}

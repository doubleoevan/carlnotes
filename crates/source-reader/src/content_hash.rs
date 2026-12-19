//! Writes the SHA-256 digest of a text.

use sha2::{Digest, Sha256};

/// Returns a text's digest as lowercase hexadecimal digits.
pub fn to_content_hash(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0xf])
        .filter_map(|digit| char::from_digit(u32::from(digit), 16))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_known_digest() {
        assert_eq!(
            to_content_hash("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}

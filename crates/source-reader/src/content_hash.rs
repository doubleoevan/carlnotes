//! Holds the SHA-256 digest of a text and writes it as lowercase hexadecimal digits.

use std::fmt::{self, Display, Formatter};

use serde::{Serialize, Serializer};
use sha2::{Digest, Sha256};

/// Holds the 32 bytes of a digest. The hexadecimal text takes twice as much, and a read holds a digest for each of its
/// files.
#[derive(Clone, Copy, Debug, Default, Eq, Hash, PartialEq)]
pub struct ContentHash([u8; 32]);

impl ContentHash {
    /// Returns the digest of a text.
    pub fn new(hashed_text: &str) -> Self {
        Self(Sha256::digest(hashed_text.as_bytes()).into())
    }

    /// Returns the digest's bytes.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl From<[u8; 32]> for ContentHash {
    fn from(digest_bytes: [u8; 32]) -> Self {
        Self(digest_bytes)
    }
}

impl Display for ContentHash {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        self.0
            .iter()
            .try_for_each(|digest_byte| write!(formatter, "{digest_byte:02x}"))
    }
}

impl Serialize for ContentHash {
    fn serialize<Output: Serializer>(&self, serializer: Output) -> Result<Output::Ok, Output::Error> {
        serializer.collect_str(self)
    }
}

/// Returns a text's digest as lowercase hexadecimal digits.
pub fn to_content_hash(text: &str) -> String {
    ContentHash::new(text).to_string()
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

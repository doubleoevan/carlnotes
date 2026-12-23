//! Holds one copy of a text that many entries of a result repeat, such as a path or a package's name.

use std::borrow::Borrow;
use std::collections::HashSet;
use std::fmt::{self, Display, Formatter};
use std::ops::Deref;
use std::sync::Arc;

use serde::{Serialize, Serializer};

/// Holds a text that other entries can share. The box keeps the text's length beside the count of its holders. Each of
/// the millions of entries that name a text takes 8 bytes.
#[derive(Clone, Debug, Default, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct SharedText(Arc<Box<str>>);

impl Deref for SharedText {
    type Target = str;

    fn deref(&self) -> &str {
        &self.0
    }
}

impl Borrow<str> for SharedText {
    fn borrow(&self) -> &str {
        &self.0
    }
}

impl Display for SharedText {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        formatter.write_str(self)
    }
}

impl From<&str> for SharedText {
    fn from(text: &str) -> Self {
        Self(Arc::new(Box::from(text)))
    }
}

impl PartialEq<&str> for SharedText {
    fn eq(&self, text: &&str) -> bool {
        **self.0 == **text
    }
}

impl Serialize for SharedText {
    fn serialize<Output: Serializer>(&self, serializer: Output) -> Result<Output::Ok, Output::Error> {
        serializer.serialize_str(self)
    }
}

/// Keeps the first copy of each text that the pool is given.
#[derive(Debug, Default)]
pub struct TextPool {
    /// Holds each text once.
    texts: HashSet<SharedText>,
}

impl TextPool {
    /// Returns the first copy of a text.
    pub fn to_shared_text(&mut self, text: &str) -> SharedText {
        if let Some(first_copy) = self.texts.get(text) {
            return first_copy.clone();
        }
        let first_copy = SharedText::from(text);
        self.texts.insert(first_copy.clone());
        first_copy
    }

    /// Replaces a text with the first copy of the same text.
    pub fn share(&mut self, text: &mut SharedText) {
        if let Some(first_copy) = self.texts.get(text) {
            *text = first_copy.clone();
        } else {
            self.texts.insert(text.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_one_copy_of_a_repeated_text() {
        // share two texts with the same characters and one other text
        let mut text_pool = TextPool::default();
        let mut shared_texts = ["src/app.ts", "src/app.ts", "src/orders.ts"].map(SharedText::from);
        for shared_text in &mut shared_texts {
            text_pool.share(shared_text);
        }

        // check that the texts with the same characters are one allocation
        assert!(Arc::ptr_eq(&shared_texts[0].0, &shared_texts[1].0));
        assert_eq!(shared_texts, ["src/app.ts", "src/app.ts", "src/orders.ts"]);
        assert_eq!(serde_json::to_string(&shared_texts[0]).unwrap(), "\"src/app.ts\"");
    }
}

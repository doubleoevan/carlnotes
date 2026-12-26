//! Says what a check in the code leaves open of a value. The reader writes a checked value as the argument of a function
//! that no code calls, and the rule files list for which Security checks that function makes the value safe.

/// Says what a check leaves open, from the least to the most.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(super) enum ValueCheck {
    /// Leaves the values that the code writes, and numbers.
    WrittenValue,
    /// Leaves letters, digits, `-` and `_`. A dot stands only where a pattern writes one.
    PlainName,
    /// Leaves dots in every place too, so the text can name any host.
    PlainText,
    /// Leaves everything in an address but its host.
    KnownHost,
}

impl ValueCheck {
    /// Returns the name of the function for a value with this check, or nothing for a value that is fixed for every
    /// Security check.
    pub(super) fn function_name(self) -> Option<&'static str> {
        match self {
            Self::WrittenValue => None,
            Self::PlainName => Some("plain name"),
            Self::PlainText => Some("plain text"),
            Self::KnownHost => Some("address with a known host"),
        }
    }
}

//! Reads the versions of gems from requirements such as `~> 7.1`.

use std::cmp::Ordering;

/// Limits the numbers of a version that a comparison reads.
const MAXIMUM_VERSION_NUMBERS: usize = 8;

/// Holds the latest version of a gem that a project can use.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) enum GemVersion {
    /// Holds a version that the project can use.
    UpTo(Vec<u32>),
    /// Holds the first version that the project cannot use.
    Before(Vec<u32>),
}

impl GemVersion {
    /// Says whether every version up to this one is below another version.
    pub(super) fn is_below(&self, compared_numbers: &[u32]) -> bool {
        match self {
            Self::UpTo(version_numbers) => compare_versions(version_numbers, compared_numbers) == Ordering::Less,
            Self::Before(version_numbers) => compare_versions(version_numbers, compared_numbers) != Ordering::Greater,
        }
    }

    /// Compares how far two limits go. The one that leaves its own version out comes first.
    pub(super) fn compare_limits(&self, other_version: &Self) -> Ordering {
        let number_order = compare_versions(self.version_numbers(), other_version.version_numbers());
        number_order.then_with(|| self.allows_itself().cmp(&other_version.allows_itself()))
    }

    /// Says whether the project can use the version with these numbers.
    fn allows_itself(&self) -> bool {
        matches!(self, Self::UpTo(_))
    }

    /// Returns the numbers of the version.
    fn version_numbers(&self) -> &[u32] {
        match self {
            Self::UpTo(version_numbers) | Self::Before(version_numbers) => version_numbers,
        }
    }
}

/// Compares two versions by their numbers. A missing number counts as zero.
fn compare_versions(first_version_numbers: &[u32], second_version_numbers: &[u32]) -> Ordering {
    let version_number_at =
        |version_numbers: &[u32], number_index: usize| version_numbers.get(number_index).copied().unwrap_or(0);

    // the first two numbers that differ decide the order
    let mut number_orders = (0..first_version_numbers.len().max(second_version_numbers.len())).map(|number_index| {
        version_number_at(first_version_numbers, number_index)
            .cmp(&version_number_at(second_version_numbers, number_index))
    });
    number_orders
        .find(|number_order| number_order.is_ne())
        .unwrap_or(Ordering::Equal)
}

/// Returns the latest version that some requirements allow together, or nothing if they set no upper limit.
pub(super) fn to_latest_version(version_requirements: &[String]) -> Option<GemVersion> {
    let latest_versions = version_requirements.iter().filter_map(|version_requirement| {
        let version_start =
            version_requirement.find(|requirement_character: char| requirement_character.is_ascii_digit())?;
        let mut version_numbers = to_version_numbers(&version_requirement[version_start..]);

        // read the sign before the version. a version alone allows only itself
        match version_requirement[..version_start].trim() {
            "" | "=" | "<=" => Some(GemVersion::UpTo(version_numbers)),
            "<" => Some(GemVersion::Before(version_numbers)),
            "~>" => {
                // raise the last number but one, so `~> 7.1.2` allows no version from 7.2 on
                if version_numbers.len() > 1 {
                    version_numbers.pop();
                }
                let last_version_number = version_numbers.last_mut()?;
                *last_version_number = last_version_number.saturating_add(1);
                Some(GemVersion::Before(version_numbers))
            }
            _ => None,
        }
    });
    latest_versions.min_by(GemVersion::compare_limits)
}

/// Returns the numbers at the start of a version. A letter ends them, so a prerelease counts as its release.
fn to_version_numbers(version_text: &str) -> Vec<u32> {
    let ends_version_number = |version_character: char| version_character != '.' && !version_character.is_ascii_digit();
    let number_text = version_text.split(ends_version_number).next().unwrap_or_default();
    let version_numbers = number_text
        .split('.')
        .map_while(|version_part| version_part.parse().ok());
    version_numbers.take(MAXIMUM_VERSION_NUMBERS).collect()
}

//! Holds the values that a manifest's code can have.

/// Holds one value.
#[derive(Clone, Debug)]
pub enum ManifestValue {
    /// A text whose every part is known.
    Text(String),
    /// A list.
    List(Vec<ManifestValue>),
    /// A call, such as `.target(name: "App")`.
    Call(Box<ManifestCall>),
    /// Two versions with `..<` or `...` between them. The last field says whether the second one belongs to it.
    Range(Box<ManifestValue>, Box<ManifestValue>, bool),
    /// Values of which a condition chooses one.
    OneOf(Vec<ManifestValue>),
    /// `nil`.
    Nothing,
    /// A value that only a run could tell.
    Unknown,
}

/// Holds a call with its arguments.
#[derive(Clone, Debug)]
pub struct ManifestCall {
    /// Holds the last word before the bracket.
    pub name: String,
    /// Holds the labels and the values.
    arguments: Vec<(Option<String>, ManifestValue)>,
    /// Counts the lines of the manifest from 1.
    pub line: u32,
}

impl ManifestValue {
    /// Returns the text of this value. A condition's first text stands for both.
    pub fn to_text(&self) -> Option<String> {
        match self {
            Self::Text(text) => Some(text.clone()),
            Self::OneOf(values) => values.iter().find_map(Self::to_text),
            _ => None,
        }
    }

    /// Returns a value that can be compared: a text, or a word such as `.regular`.
    pub fn to_word(&self) -> Option<String> {
        match self {
            Self::Text(text) => Some(text.clone()),
            Self::Call(call) if call.arguments.is_empty() => Some(format!(".{}", call.name)),
            _ => None,
        }
    }

    /// Returns a version as a text, also for `Version(1, 2, 3)` and `Version("1.2.3")`.
    pub fn to_version_text(&self) -> Option<String> {
        match self {
            Self::Call(call) if call.name == "Version" => {
                let version_parts: Vec<String> = call.arguments().filter_map(|(_, value)| value.to_text()).collect();
                (!version_parts.is_empty()).then(|| version_parts.join("."))
            }
            _ => self.to_text(),
        }
    }

    /// Lists the values of a list, and of both lists of a condition. A value that is no list stands alone.
    pub fn list_items(&self) -> Vec<&ManifestValue> {
        match self {
            Self::Nothing => Vec::new(),
            Self::List(values) => values.iter().flat_map(Self::flat_items).collect(),
            Self::OneOf(values) => values.iter().flat_map(Self::list_items).collect(),
            value => vec![value],
        }
    }

    /// Opens the values that a condition chooses from, but no list inside a list.
    fn flat_items(&self) -> Vec<&ManifestValue> {
        match self {
            Self::OneOf(values) => values.iter().flat_map(Self::list_items).collect(),
            Self::Nothing => Vec::new(),
            value => vec![value],
        }
    }

    /// Joins this value with one that a condition can put in its place.
    pub fn or(self, other: Self) -> Self {
        match (self, other) {
            (Self::OneOf(mut values), other) => {
                values.push(other);
                Self::OneOf(values)
            }
            (value, other) => Self::OneOf(vec![value, other]),
        }
    }

    /// Counts the values that this one holds, so that a copy of a large one costs its size.
    pub fn size(&self) -> usize {
        match self {
            Self::List(values) | Self::OneOf(values) => 1 + values.iter().map(Self::size).sum::<usize>(),
            Self::Call(call) => 1 + call.arguments.iter().map(|(_, value)| value.size()).sum::<usize>(),
            Self::Text(text) => 1 + text.len() / 64,
            Self::Range(first, last, _) => 1 + first.size() + last.size(),
            _ => 1,
        }
    }
}

impl ManifestCall {
    /// Creates a call.
    pub fn new(name: String, arguments: Vec<(Option<String>, ManifestValue)>, line: u32) -> Self {
        Self { name, arguments, line }
    }

    /// Lists the arguments with their labels.
    pub fn arguments(&self) -> impl Iterator<Item = (Option<&str>, &ManifestValue)> {
        self.arguments.iter().map(|(label, value)| (label.as_deref(), value))
    }

    /// Lists the arguments that have a label.
    pub fn labeled_values(&self) -> impl Iterator<Item = (&str, &ManifestValue)> {
        self.arguments
            .iter()
            .filter_map(|(label, value)| Some((label.as_deref()?, value)))
    }

    /// Finds the value of a label.
    pub fn value(&self, label: &str) -> Option<&ManifestValue> {
        self.labeled_values()
            .find(|(argument_label, _)| *argument_label == label)
            .map(|(_, value)| value)
    }

    /// Finds the value of a label to change it. Adds an empty list if the call has no such argument.
    pub fn list_of_label(&mut self, label: &str) -> &mut ManifestValue {
        let known_index = self
            .arguments
            .iter()
            .position(|(argument_label, _)| argument_label.as_deref() == Some(label));

        // add the list that the manifest left out
        let argument_index = known_index.unwrap_or_else(|| {
            self.arguments
                .push((Some(label.to_owned()), ManifestValue::List(Vec::new())));
            self.arguments.len() - 1
        });
        &mut self.arguments[argument_index].1
    }

    /// Returns the text of a label.
    pub fn text(&self, label: &str) -> Option<String> {
        self.value(label)?.to_text()
    }

    /// Lists the texts of a label's list.
    pub fn texts(&self, label: &str) -> Vec<String> {
        self.value(label)
            .into_iter()
            .flat_map(ManifestValue::list_items)
            .filter_map(ManifestValue::to_text)
            .collect()
    }
}

/// Adds a value to another one: a list to a list and a text to a text.
pub fn add_member_value(changed_value: &mut ManifestValue, value: ManifestValue) {
    match (&mut *changed_value, value) {
        (ManifestValue::Text(text), ManifestValue::Text(added_text)) => text.push_str(&added_text),
        (ManifestValue::Text(_), _) => *changed_value = ManifestValue::Unknown,
        (_, value) => append_items(changed_value, value.list_items().into_iter().cloned().collect()),
    }
}

/// Adds items to a list. An unknown value becomes a list with an unknown item in it.
pub fn append_items(changed_value: &mut ManifestValue, items: Vec<ManifestValue>) {
    match changed_value {
        ManifestValue::List(values) => values.extend(items),
        other_value => {
            let mut values: Vec<ManifestValue> = other_value.list_items().into_iter().cloned().collect();
            values.extend(items);
            *other_value = ManifestValue::List(values);
        }
    }
}

/// Changes a known text.
pub fn change_text(value: &ManifestValue, change: fn(&str) -> String) -> ManifestValue {
    value
        .to_text()
        .map_or(ManifestValue::Unknown, |text| ManifestValue::Text(change(&text)))
}

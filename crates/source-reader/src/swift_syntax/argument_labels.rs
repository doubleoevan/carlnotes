//! Compares the labels that a Swift call writes with the parameters of a function. The labels belong to a function's
//! name: `load(id:)` and `load(from:)` are two functions.
//!
//! A function's parameters are one text, such as `id:from=:names...:done{=:`. The marks after a label say that a call
//! can leave the parameter out (`=`), that it takes any number of values (`...`) or that it takes a function (`{`).
//! The labels of a call are a text of the same form without marks, such as `id:from:`. A function after the
//! parentheses has the label `{`.

use std::fmt::Write;

/// Stands for a value with no label.
pub(super) const ANY_LABEL: &str = "_";

/// Stands for a function after the parentheses of a call.
pub(super) const TRAILING_FUNCTION: &str = "{";

/// Holds one parameter as a call sees it.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct ParameterLabel<'source> {
    /// Holds the label that a call writes, or `_`.
    pub(super) label: &'source str,
    /// Marks a parameter that a call can leave out.
    pub(super) has_default: bool,
    /// Marks a parameter that takes any number of values.
    pub(super) is_variadic: bool,
    /// Marks a parameter that takes a function.
    pub(super) is_function: bool,
}

/// Writes the parameters of a function as one text.
pub(super) fn write_parameter_labels(parameter_labels: &[ParameterLabel<'_>]) -> String {
    let mut labels_text = String::new();
    for parameter_label in parameter_labels {
        let variadic_mark = if parameter_label.is_variadic {
            "..."
        } else {
            ""
        };

        // mark a parameter that takes a function
        let function_mark = if parameter_label.is_function {
            TRAILING_FUNCTION
        } else {
            ""
        };

        // mark one that the call can leave out
        let default_mark = if parameter_label.has_default {
            "="
        } else {
            ""
        };

        // writing to a text never fails
        let _ = write!(
            labels_text,
            "{}{variadic_mark}{function_mark}{default_mark}:",
            parameter_label.label
        );
    }
    labels_text
}

/// Reads one parameter back from the text of a function's parameters.
fn read_parameter_label(label_text: &str) -> ParameterLabel<'_> {
    let (label_text, has_default) = split_mark(label_text, "=");
    let (label_text, is_function) = split_mark(label_text, TRAILING_FUNCTION);
    let (label, is_variadic) = split_mark(label_text, "...");
    ParameterLabel {
        label,
        has_default,
        is_variadic,
        is_function,
    }
}

/// Splits a mark from the end of a text and says whether the text had it.
fn split_mark<'text>(marked_text: &'text str, mark: &str) -> (&'text str, bool) {
    marked_text
        .strip_suffix(mark)
        .map_or((marked_text, false), |plain_text| (plain_text, true))
}

/// Says whether a call with some labels can call a function with some parameters. Every value of the call takes the
/// next parameter with its label, and a parameter in between must have a value of its own.
pub(super) fn fits_parameters(call_labels: &str, function_parameters: &str) -> bool {
    let mut open_parameters = function_parameters.split_terminator(':').map(read_parameter_label);
    let mut last_parameter = ParameterLabel::default();
    for call_label in call_labels.split_terminator(':') {
        // a value with no label can be one more value of the parameter before it
        if call_label == ANY_LABEL && last_parameter.is_variadic {
            continue;
        }

        // go past the parameters that the call leaves out
        loop {
            let Some(open_parameter) = open_parameters.next() else {
                return false;
            };

            // the name of a function type can hide that the last parameter takes a function
            let is_last = open_parameters.clone().next().is_none();
            let takes_value = if call_label == TRAILING_FUNCTION {
                // Leave a defaulted closure empty if a later one needs the trailing value.
                let needs_later = open_parameter.has_default
                    && open_parameters
                        .clone()
                        .any(|later| later.is_function && !later.has_default);
                (open_parameter.is_function || is_last) && !needs_later
            } else {
                open_parameter.label == call_label
            };

            // go on with the next value of the call
            if takes_value {
                last_parameter = open_parameter;
                break;
            }

            // the call must fill a parameter with no value of its own
            if !open_parameter.has_default && !open_parameter.is_variadic {
                return false;
            }
        }
    }

    // the parameters after the last value need values of their own
    open_parameters.all(|open_parameter| open_parameter.has_default || open_parameter.is_variadic)
}

/// Finds the parameter that takes a value of a call, by the value's label and the count of the values before it.
/// Returns the index of the parameter.
pub(super) fn find_parameter(function_parameters: &str, value_label: &str, earlier_count: usize) -> Option<usize> {
    let parameter_labels = function_parameters.split_terminator(':').map(read_parameter_label);
    let mut parameters = parameter_labels.enumerate();
    match value_label {
        // a function after the parentheses goes to the next parameter for one. a parameter that needs a value of its
        // own comes first
        TRAILING_FUNCTION => {
            let mut open_functions =
                parameters.filter(|(index, parameter)| *index >= earlier_count && parameter.is_function);
            let needed_function = open_functions.clone().find(|(_, parameter)| !parameter.has_default);
            needed_function.or_else(|| open_functions.next())
        }
        ANY_LABEL => parameters.find(|(index, parameter)| *index >= earlier_count && parameter.label == ANY_LABEL),
        _ => parameters.find(|(_, parameter)| parameter.label == value_label),
    }
    .map(|(index, _)| index)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fills_the_required_trailing_closure() {
        assert!(fits_parameters("{:", "start{=:done{:"));
        assert!(!fits_parameters("{:", "start{:done{:"));
    }

    #[test]
    fn finds_the_parameter_of_a_value() {
        for (function_parameters, value_label, earlier_count, index) in [
            ("id:from:", "from", 1, Some(1)),
            ("id:from:", "to", 1, None),
            ("_:_:", "_", 1, Some(1)),
            ("_:limit=:_:", "_", 1, Some(2)),
            ("id:_:", "_", 0, Some(1)),
            // a function after the parentheses
            ("_:done{:", "{", 1, Some(1)),
            ("start{=:done{:", "{", 0, Some(1)),
            ("start{=:done{=:", "{", 0, Some(0)),
            ("start{:done{:", "{", 1, Some(1)),
            ("id:", "{", 0, None),
        ] {
            assert_eq!(
                find_parameter(function_parameters, value_label, earlier_count),
                index,
                "{function_parameters} {value_label}"
            );
        }
    }

    #[test]
    fn writes_the_parameters_of_a_function() {
        let parameter_labels = [
            ParameterLabel {
                label: "id",
                ..ParameterLabel::default()
            },
            ParameterLabel {
                label: "names",
                is_variadic: true,
                ..ParameterLabel::default()
            },
            ParameterLabel {
                label: "done",
                has_default: true,
                is_function: true,
                ..ParameterLabel::default()
            },
        ];
        assert_eq!(write_parameter_labels(&parameter_labels), "id:names...:done{=:");
        assert_eq!(write_parameter_labels(&[]), "");
    }

    #[test]
    fn compares_a_call_with_the_parameters() {
        for (call_labels, function_parameters, fits) in [
            ("", "", true),
            ("id:", "id:", true),
            ("from:", "id:", false),
            ("_:", "id:", false),
            ("", "id:", false),
            ("id:", "", false),
            // a call can leave out a parameter with a value of its own
            ("id:", "id:limit=:", true),
            ("id:limit:", "id:limit=:", true),
            ("limit:id:", "id:limit=:", false),
            ("id:page:", "id:limit=:page:", true),
            ("id:page:", "id:limit:page:", false),
            // a parameter can take any number of values
            ("_:_:_:", "_...:", true),
            ("_:_:separator:", "_...:separator=:", true),
            ("", "_...:", true),
            ("_:_:", "_:", false),
            // a function after the parentheses takes the next parameter for a function
            ("{:", "done{:", true),
            ("id:{:", "id:done{=:", true),
            ("id:{:", "id:limit=:done{:", true),
            ("{:", "id:done{:", false),
            ("id:{:", "id:completion:", true),
            ("id:{:", "id:limit=:completion=:", true),
            ("{:onError:", "done{:onError{:", true),
            ("{:", "id:limit:", false),
        ] {
            assert_eq!(
                fits_parameters(call_labels, function_parameters),
                fits,
                "{call_labels} {function_parameters}"
            );
        }
    }
}

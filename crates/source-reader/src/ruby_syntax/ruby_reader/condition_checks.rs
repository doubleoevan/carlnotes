//! Reads which values a condition checks. A value counts as checked if it is in a list that the project writes, or if it
//! has the form of a plain pattern.

use tree_sitter::Node;

use super::RubyReader;
use super::addresses::HOST_ATTRIBUTES;
use super::checked_values::CheckedValue;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::plain_patterns::{find_whole_text_check, list_constant_patterns};
use crate::ruby_syntax::relation_names::{MODULE_SEPARATOR, is_plural_name};
use crate::ruby_syntax::value_checks::ValueCheck;
use crate::syntax_tree::{first_syntax_child, list_syntax_children};

/// Limits the bytes of a condition that the reader looks into. A longer one says nothing.
const MAXIMUM_CONDITION_BYTES: usize = 1024;

/// Limits the operations inside each other that the reader follows in a condition.
pub(super) const MAXIMUM_CONDITION_DEPTH: usize = 16;

/// Limits the calls between a list and the constant that it comes from, as in `Rental.columns.map(&:name)`.
const MAXIMUM_LIST_CALLS: usize = 8;

/// Ends the names of the lists that a visitor fills, such as `params` and `rental_params`.
const VISITOR_LIST_ENDS: [&str; 3] = ["cookies", "headers", "params"];

/// Lists the methods that add what they get to a list.
const EXTENDING_METHODS: [&str; 9] = [
    "append", "concat", "insert", "merge", "prepend", "push", "replace", "union", "unshift",
];

/// Lists the methods that read rows, whose texts a visitor can have written.
const ROW_METHODS: [&str; 8] = ["all", "distinct", "joins", "limit", "order", "pick", "pluck", "where"];

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Lists the values that the condition of an `if` or an `unless` checks for the first branch, or for the other one.
    pub(super) fn list_branch_checks(
        &self,
        branch_node: Node<'tree>,
        is_first_branch: bool,
    ) -> Vec<CheckedValue<'source>> {
        let Some(condition_node) = to_field(branch_node, RUBY_FIELDS.condition) else {
            return Vec::new();
        };
        let is_negated_branch = branch_node.kind().starts_with("unless");
        self.list_checks(condition_node, is_first_branch != is_negated_branch, 0)
    }

    /// Lists the values that the left side of an `&&` or an `||` checks for the right side.
    pub(super) fn list_left_checks(&self, operation_node: Node<'tree>) -> Vec<CheckedValue<'source>> {
        let must_hold = match self.read_operator_text(operation_node) {
            "&&" | "and" => true,
            "||" | "or" => false,
            _ => return Vec::new(),
        };
        let left_node = to_field(operation_node, RUBY_FIELDS.left);
        left_node.map_or_else(Vec::new, |left_node| self.list_checks(left_node, must_hold, 0))
    }

    /// Lists the value that a `case` compares with the fixed values of one of its branches.
    pub(super) fn list_case_checks(&self, branch_node: Node<'tree>) -> Vec<CheckedValue<'source>> {
        let case_node = self.open_nodes.iter().rev().nth(1).map(|open_node| open_node.node);
        let compared_node = case_node.and_then(|case_node| to_field(case_node, RUBY_FIELDS.value));
        let Some(compared_node) = compared_node else {
            return Vec::new();
        };

        // ask each pattern in front of the code. the name of a class such as `String` says nothing about the value
        let mut branch_children = list_syntax_children(branch_node);
        branch_children.retain(|child_node| to_ruby_kind(*child_node) != RubyKind::Body);
        let pattern_checks = branch_children.iter().map(|pattern_node| {
            let written_value = first_syntax_child(*pattern_node).unwrap_or(*pattern_node);
            let is_constant_name = matches!(
                to_ruby_kind(written_value),
                RubyKind::Constant | RubyKind::ScopedConstant
            );
            let find_own_list_check =
                || (!is_constant_name && self.is_own_list(written_value)).then_some(ValueCheck::WrittenValue);
            self.find_comparison_check(*pattern_node)
                .or_else(|| self.find_comparison_check(written_value))
                .or_else(find_own_list_check)
        });

        // take the pattern that leaves the most open
        let pattern_checks: Option<Vec<ValueCheck>> = pattern_checks.collect();
        let value_check = pattern_checks.and_then(|pattern_checks| pattern_checks.into_iter().max());
        value_check.map_or_else(Vec::new, |value_check| {
            self.list_checked_values(compared_node, value_check)
        })
    }

    /// Lists the values that a condition checks if it holds, or if it does not.
    fn list_checks(
        &self,
        condition_node: Node<'tree>,
        must_hold: bool,
        condition_depth: usize,
    ) -> Vec<CheckedValue<'source>> {
        if condition_depth == MAXIMUM_CONDITION_DEPTH || condition_node.byte_range().len() > MAXIMUM_CONDITION_BYTES {
            return Vec::new();
        }
        let list_inner_checks = |inner_node: Option<Node<'tree>>, must_hold| match inner_node {
            Some(inner_node) => self.list_checks(inner_node, must_hold, condition_depth + 1),
            None => Vec::new(),
        };

        // go into brackets and a negation
        match to_ruby_kind(condition_node) {
            RubyKind::Body => list_inner_checks(first_syntax_child(condition_node), must_hold),
            RubyKind::Operation if self.node_text(condition_node).starts_with(['!', 'n']) => {
                list_inner_checks(first_syntax_child(condition_node), !must_hold)
            }
            RubyKind::Call if self.is_negated_call(condition_node) != must_hold => {
                self.list_call_checks(condition_node)
            }

            // look at both sides of an operator
            RubyKind::Binary => {
                let [left_node, right_node] =
                    [RUBY_FIELDS.left, RUBY_FIELDS.right].map(|side_field| to_field(condition_node, side_field));
                match self.read_operator_text(condition_node) {
                    // read what each side checks
                    "&&" | "and" | "||" | "or" => {
                        let mut left_checks = list_inner_checks(left_node, must_hold);
                        let right_checks = list_inner_checks(right_node, must_hold);
                        let needs_both_sides =
                            matches!(self.read_operator_text(condition_node), "&&" | "and") == must_hold;

                        // keep what both sides check if only one of them has to hold
                        if needs_both_sides {
                            left_checks.extend(right_checks);
                        } else {
                            left_checks.retain_mut(|left_value| keep_weaker_check(left_value, &right_checks));
                        }
                        left_checks
                    }
                    "==" | "===" if must_hold => self.list_compared_values([left_node, right_node]),
                    "!=" if !must_hold => self.list_compared_values([left_node, right_node]),
                    "=~" if must_hold => self.list_matched_values([left_node, right_node]),
                    "!~" if !must_hold => self.list_matched_values([left_node, right_node]),
                    _ => Vec::new(),
                }
            }
            _ => Vec::new(),
        }
    }

    /// Says whether a call is true for a value that is not in a list, as `exclude?` is.
    fn is_negated_call(&self, call_node: Node<'tree>) -> bool {
        to_field(call_node, RUBY_FIELDS.method).is_some_and(|name_node| self.node_text(name_node) == "exclude?")
    }

    /// Lists the values that a call checks, such as `field` for `FIELDS.include?(field)` and `field.in?(FIELDS)`.
    fn list_call_checks(&self, call_node: Node<'tree>) -> Vec<CheckedValue<'source>> {
        let first_argument = to_field(call_node, RUBY_FIELDS.arguments).and_then(first_syntax_child);
        let (Some(object_node), Some(name_node), Some(argument_node)) = (
            to_field(call_node, RUBY_FIELDS.receiver),
            to_field(call_node, RUBY_FIELDS.method),
            first_argument,
        ) else {
            return Vec::new();
        };

        // tell the list from the value
        match self.node_text(name_node) {
            "cover?" | "exclude?" | "has_key?" | "include?" | "key?" | "member?" if self.is_own_list(object_node) => {
                self.list_checked_values(argument_node, ValueCheck::WrittenValue)
            }
            "in?" if self.is_own_list(argument_node) => self.list_checked_values(object_node, ValueCheck::WrittenValue),
            "match" | "match?" => self.list_matched_values([Some(object_node), Some(argument_node)]),
            _ => Vec::new(),
        }
    }

    /// Lists the value that a comparison checks: the side whose other side is fixed.
    fn list_compared_values(&self, compared_nodes: [Option<Node<'tree>>; 2]) -> Vec<CheckedValue<'source>> {
        self.list_values_beside(compared_nodes, |side_node| self.find_comparison_check(side_node))
    }

    /// Lists the value that a pattern checks: the side whose other side is a pattern for plain texts.
    fn list_matched_values(&self, matched_nodes: [Option<Node<'tree>>; 2]) -> Vec<CheckedValue<'source>> {
        self.list_values_beside(matched_nodes, |side_node| self.find_pattern_check(side_node))
    }

    /// Lists the value on one side of an operator if the other side says something about it.
    fn list_values_beside(
        &self,
        side_nodes: [Option<Node<'tree>>; 2],
        find_side_check: impl Fn(Node<'tree>) -> Option<ValueCheck>,
    ) -> Vec<CheckedValue<'source>> {
        let [Some(left_node), Some(right_node)] = side_nodes else {
            return Vec::new();
        };

        // take the side that can change
        if let Some(value_check) = find_side_check(right_node) {
            self.list_checked_values(left_node, value_check)
        } else if let Some(value_check) = find_side_check(left_node) {
            self.list_checked_values(right_node, value_check)
        } else {
            Vec::new()
        }
    }

    /// Lists a checked value, and each value that the code writes in another form for the check, such as `name` in
    /// `name.to_s.downcase` and `url` in `URI.parse(url).host`. They stand from the outside in.
    fn list_checked_values(
        &self,
        value_node: Node<'tree>,
        first_value_check: ValueCheck,
    ) -> Vec<CheckedValue<'source>> {
        let mut checked_values = Vec::new();
        let mut value_check = first_value_check;
        let mut next_node = Some(value_node);

        // go from each value to the one that it is made of
        while let Some(checked_node) = next_node {
            let checked_code = self.node_text(checked_node);
            checked_values.push(CheckedValue {
                checked_code,
                value_check,
            });

            // the check of a host says nothing about the rest of its address. one that allows any host says nothing at all
            next_node = self.find_original_value_node(checked_node);
            if self.reads_host(checked_node) {
                next_node = next_node.filter(|_| value_check != ValueCheck::PlainText);
                value_check = ValueCheck::KnownHost;
            }
        }
        checked_values
    }

    /// Says whether a node reads the host of an address.
    fn reads_host(&self, call_node: Node<'tree>) -> bool {
        let name_node = to_field(call_node, RUBY_FIELDS.method);
        name_node.is_some_and(|name_node| HOST_ATTRIBUTES.contains(&self.node_text(name_node)))
    }

    /// Returns the value that a call writes in another form, or the address that it reads.
    fn find_original_value_node(&self, call_node: Node<'tree>) -> Option<Node<'tree>> {
        let method_name = self.node_text(to_field(call_node, RUBY_FIELDS.method)?);
        let object_node = to_field(call_node, RUBY_FIELDS.receiver);
        match method_name {
            "downcase" | "host" | "hostname" | "presence" | "strip" | "to_s" | "to_str" | "to_sym" | "upcase" => {
                object_node
            }

            // take the address of `URI(url)` and `Addressable::URI.parse(url)`
            "URI" | "parse" if object_node.is_none_or(|object_node| self.node_text(object_node).ends_with("URI")) => {
                to_field(call_node, RUBY_FIELDS.arguments).and_then(first_syntax_child)
            }
            _ => None,
        }
    }

    /// Finds what a comparison with a node says about a value. A text, a symbol and a number are values that the code
    /// writes, and a pattern can be one for plain texts. A constant whose pattern the file does not show holds a fixed
    /// value.
    fn find_comparison_check(&self, value_node: Node<'tree>) -> Option<ValueCheck> {
        let value_code = self.node_text(value_node);
        let is_written_value = match to_ruby_kind(value_node) {
            RubyKind::Symbol | RubyKind::Literal | RubyKind::TrueWord | RubyKind::BareText => true,
            RubyKind::Text => !self.has_inner_code(value_node),
            RubyKind::Constant | RubyKind::ScopedConstant if self.find_constant_pattern(value_code).is_none() => {
                is_value_constant_name(value_code)
            }
            _ => return self.find_pattern_check(value_node),
        };
        is_written_value.then_some(ValueCheck::WrittenValue)
    }

    /// Finds what a match with a node says about a value. The node is a pattern, or a constant of the file that holds one.
    fn find_pattern_check(&self, pattern_node: Node<'tree>) -> Option<ValueCheck> {
        let written_code = self.node_text(pattern_node);
        let pattern_code = match to_ruby_kind(pattern_node) {
            RubyKind::Constant | RubyKind::ScopedConstant => self.find_constant_pattern(written_code),
            _ => Some(written_code),
        };
        find_whole_text_check(pattern_code?)
    }

    /// Returns the pattern that a constant of the file holds.
    fn find_constant_pattern(&self, constant_name: &str) -> Option<&'source str> {
        let own_name = to_own_name(constant_name);
        let list_patterns = || list_constant_patterns(self.source_text);
        self.constant_patterns.get_or_init(list_patterns).get(own_name).copied()
    }

    /// Says whether a node is a list that the project writes: a written one, a constant, what a class says about itself,
    /// or a variable or a method with the name of a list. The rows of a table and what a visitor sends are none.
    fn is_own_list(&self, list_node: Node<'tree>) -> bool {
        let mut source_node = list_node;
        let mut reads_rows = false;
        for _ in 0..MAXIMUM_LIST_CALLS {
            let source_code = self.node_text(source_node);
            match to_ruby_kind(source_node) {
                RubyKind::TextList => return !self.has_inner_code(source_node),
                RubyKind::Array | RubyKind::Binary | RubyKind::Hash => return self.holds_written_items(source_node),
                RubyKind::Constant | RubyKind::ScopedConstant => {
                    return !reads_rows || is_value_constant_name(source_code);
                }
                RubyKind::Identifier | RubyKind::InstanceVariable => {
                    return !reads_rows && is_project_list_name(source_code);
                }

                // go back to the start of a chain of calls. a method of the own object counts by its name
                RubyKind::Call | RubyKind::ElementRead | RubyKind::Splat | RubyKind::Body => {
                    let method_node = to_field(source_node, RUBY_FIELDS.method);
                    let method_name = method_node.map_or("", |method_node| self.node_text(method_node));
                    let Some(object_node) = find_read_object(source_node) else {
                        return !reads_rows && is_project_list_name(method_name);
                    };

                    // stop at a call that adds an item that the project does not write
                    let added_items = to_field(source_node, RUBY_FIELDS.arguments)
                        .filter(|_| EXTENDING_METHODS.contains(&method_name));
                    if added_items.is_some_and(|added_items| !self.holds_written_items(added_items)) {
                        return false;
                    }

                    // read the object before the dot
                    reads_rows |= ROW_METHODS.contains(&method_name);
                    source_node = object_node;
                }
                _ => return false,
            }
        }
        false
    }

    /// Says whether the project writes every item of a list, every key of a hash, or both sides of `COLUMNS - HIDDEN`. A
    /// call such as `params[:sort]` can return what a visitor sent, and a long list says nothing.
    fn holds_written_items(&self, list_node: Node<'tree>) -> bool {
        let is_short_list = list_node.byte_range().len() <= MAXIMUM_CONDITION_BYTES;
        let mut list_items = list_syntax_children(list_node).into_iter();
        is_short_list
            && list_items.all(|item_node| {
                // take the key of a pair, because a check of a hash compares the keys
                let item_key = to_field(item_node, RUBY_FIELDS.key);
                let compared_node = item_key
                    .filter(|_| to_ruby_kind(item_node) == RubyKind::Pair)
                    .unwrap_or(item_node);

                // say whether the code writes it
                match to_ruby_kind(compared_node) {
                    RubyKind::Literal | RubyKind::Symbol | RubyKind::TrueWord => true,
                    RubyKind::Text | RubyKind::ChainedText => !self.has_inner_code(compared_node),
                    _ => self.is_own_list(compared_node),
                }
            })
    }

    /// Returns the sign of an operation.
    pub(super) fn read_operator_text(&self, operation_node: Node<'tree>) -> &'source str {
        to_field(operation_node, RUBY_FIELDS.operator).map_or("", |operator_node| self.node_text(operator_node))
    }
}

/// Gives a value the weaker one of its two checks. Returns false if the other side of the operator checks it nowhere.
fn keep_weaker_check(left_value: &mut CheckedValue<'_>, right_checks: &[CheckedValue<'_>]) -> bool {
    let mut right_values = right_checks.iter();
    let Some(right_value) = right_values.find(|right_value| right_value.checked_code == left_value.checked_code) else {
        return false;
    };
    left_value.value_check = left_value.value_check.max(right_value.value_check);
    true
}

/// Returns the object that a call or an element is read from, or what a splat or a body holds. The own object is none.
fn find_read_object(source_node: Node<'_>) -> Option<Node<'_>> {
    let object_node = match to_ruby_kind(source_node) {
        RubyKind::Call => to_field(source_node, RUBY_FIELDS.receiver),
        RubyKind::ElementRead => to_field(source_node, RUBY_FIELDS.object),
        _ => first_syntax_child(source_node),
    };
    object_node.filter(|object_node| to_ruby_kind(*object_node) != RubyKind::OwnObject)
}

/// Says whether a constant holds a value and no class, because its name has no small letter.
fn is_value_constant_name(constant_name: &str) -> bool {
    !to_own_name(constant_name).contains(|name_letter: char| name_letter.is_ascii_lowercase())
}

/// Returns the name of a constant without the names of the types around it.
fn to_own_name(constant_name: &str) -> &str {
    constant_name.rsplit(MODULE_SEPARATOR).next().unwrap_or_default()
}

/// Says whether a variable or a method has the name of a list that the project writes.
fn is_project_list_name(written_name: &str) -> bool {
    is_plural_name(written_name)
        && !VISITOR_LIST_ENDS
            .iter()
            .any(|list_end| written_name.ends_with(list_end))
}

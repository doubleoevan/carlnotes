//! Follows what the lists of a PHP file hold under each key.

use tree_sitter::Node;

use super::PhpReader;
use crate::php_syntax::facts::{CONSTANT_EXPRESSION, EMPTY_LIST, FactId, PhpExpression, UNKNOWN_EXPRESSION};
use crate::php_syntax::node_kinds::{PhpKind, to_php_kind};

/// Limits the values of an array that statements add to one by one. A longer one becomes a part of a new array.
const MAXIMUM_ADDED_VALUES: usize = 64;

/// Says where an array holds the item of a key.
enum ItemIndex {
    /// Holds the index of the last item under the key.
    Known(usize),
    /// Marks a key that the code gives no item.
    Missing,
    /// Marks an array with a key that only the running code knows.
    Unknown,
}

impl<'tree> PhpReader<'_, 'tree> {
    /// Adds an item to the list that a node names, or replaces the one under a key. `$parts['where'][] = $text` changes
    /// the list under `where` and, with it, the list that the variable holds.
    pub(super) fn add_list_item(&mut self, list_node: Node<'tree>, key_node: Option<Node<'tree>>, item_value: FactId) {
        // list the keys from the item outward
        let mut item_keys = vec![self.read_known_key(key_node)];
        let mut outer_node = list_node;
        while to_php_kind(outer_node) == PhpKind::Subscript {
            item_keys.push(self.read_known_key(outer_node.named_child(1)));

            // read the list of the item, which stands before its key
            let Some(inner_node) = outer_node.named_child(0) else {
                return;
            };
            outer_node = inner_node;
        }

        // find the variable or the property that holds the outermost list. the earlier items of a property stay unread
        let is_variable = to_php_kind(outer_node) == PhpKind::Variable;
        let variable_name = is_variable.then(|| self.to_variable_name(outer_node));
        let own_property = self.find_own_property(outer_node, item_value);
        if !is_variable && own_property.is_none() {
            return;
        }

        // find the list under each key
        let outer_list = variable_name.and_then(|variable_name| self.scoped_variables.find_variable(variable_name));
        let mut known_lists = vec![outer_list.unwrap_or_else(|| self.add_empty_list())];
        for item_key in item_keys[1..].iter().rev() {
            let inner_list = self.find_list_item(known_lists[known_lists.len() - 1], *item_key);
            known_lists.push(inner_list);
        }

        // put the item into the innermost list and each changed list into the one around it
        let can_run_again = self.fact_builder.is_in_loop()
            || variable_name.is_some_and(|variable_name| self.scoped_variables.is_shared_variable(variable_name));
        let mut changed_value = item_value;
        for item_key in item_keys {
            let known_list = known_lists.pop().unwrap_or(UNKNOWN_EXPRESSION);
            changed_value = self.add_to_list(known_list, item_key, changed_value, can_run_again);
        }

        // keep the changed list
        if let Some(variable_name) = variable_name {
            self.scoped_variables.set_variable(variable_name, changed_value);
        } else if let Some((owner_type, property_name)) = own_property {
            self.fact_builder
                .append_to_property(owner_type, property_name, changed_value);
        }
    }

    /// Returns the value of a key that the code writes as a text. Any other key is unknown.
    fn read_known_key(&mut self, key_node: Option<Node<'tree>>) -> FactId {
        let known_key = key_node.filter(|key_node| to_php_kind(*key_node) == PhpKind::Text);
        known_key.map_or(UNKNOWN_EXPRESSION, |key_node| self.read_known_text(key_node))
    }

    /// Returns a list with one more item, or with another item under a key.
    fn add_to_list(&mut self, known_list: FactId, item_key: FactId, item_value: FactId, can_run_again: bool) -> FactId {
        // keep an unknown list and a list of the request as they are
        if known_list == UNKNOWN_EXPRESSION || self.fact_builder.holds_request_value(known_list) {
            return known_list;
        }

        // let the list grow, because code that runs again adds an item each time. an item with a key of its own
        // replaces the last one
        if item_key == UNKNOWN_EXPRESSION && can_run_again {
            return self.fact_builder.add_expression(PhpExpression::AppendedList {
                earlier_list: known_list,
                added_item: item_value,
            });
        }

        // go on with the items of a known array. any other list and a long array become a part of a new array
        let file_facts = &self.fact_builder.file_facts;
        let mut array_items = match file_facts.expression(known_list) {
            PhpExpression::Array(item_list) if file_facts.list_values(item_list).len() < MAXIMUM_ADDED_VALUES => {
                file_facts.list_values(item_list).to_vec()
            }

            // start the new array with every item of the earlier list
            _ => {
                let earlier_items = self.fact_builder.share_expression(PhpExpression::Spread(known_list));
                vec![UNKNOWN_EXPRESSION, earlier_items]
            }
        };

        // take the place of the item under the same key
        match self.find_item_index(&array_items, item_key) {
            ItemIndex::Known(item_index) => array_items[item_index] = item_value,
            ItemIndex::Missing | ItemIndex::Unknown => array_items.extend([item_key, item_value]),
        }
        self.add_array(&array_items)
    }

    /// Returns what a list holds under a key.
    pub(super) fn find_list_item(&mut self, list_value: FactId, item_key: FactId) -> FactId {
        match self.list_known_items(list_value, item_key) {
            // return an empty list for a key that the code never writes
            Some(known_items) if known_items.is_empty() => self.add_empty_list(),
            Some(known_items) => self.add_choice(&known_items),
            None => self.add_value_part(PhpExpression::Element(list_value), list_value),
        }
    }

    /// Lists what a list can hold under a key, or returns nothing if the code does not show it.
    pub(super) fn list_known_items(&self, list_value: FactId, item_key: FactId) -> Option<Vec<FactId>> {
        // collect what each possible list holds under the key. each list has to be an array that the code writes
        let file_facts = &self.fact_builder.file_facts;
        let mut known_items = Vec::new();
        for possible_list in file_facts.list_choices(&list_value) {
            let PhpExpression::Array(item_list) = file_facts.expression(*possible_list) else {
                return None;
            };
            let array_items = file_facts.list_values(item_list);
            match self.find_item_index(array_items, item_key) {
                ItemIndex::Known(item_index) => known_items.push(array_items[item_index]),
                ItemIndex::Missing => {}
                ItemIndex::Unknown => return None,
            }
        }
        Some(known_items)
    }

    /// Finds the item of a key in an array's list, which has a key before each value. The last item of the key counts.
    fn find_item_index(&self, array_items: &[FactId], item_key: FactId) -> ItemIndex {
        let is_text = |key_value: FactId| {
            matches!(
                self.fact_builder.file_facts.expression(key_value),
                PhpExpression::Text(_)
            )
        };
        if !is_text(item_key) {
            return ItemIndex::Unknown;
        }

        // go back from the last item
        let (item_pairs, _) = array_items.as_chunks::<2>();
        for (pair_index, [pair_key, _]) in item_pairs.iter().enumerate().rev() {
            if *pair_key == item_key {
                return ItemIndex::Known(pair_index * 2 + 1);
            }

            // stop at a key that the reader does not know. a long text and a number are other keys
            if !is_text(*pair_key) && *pair_key != CONSTANT_EXPRESSION {
                return ItemIndex::Unknown;
            }
        }
        ItemIndex::Missing
    }

    /// Returns the value of a list with no items.
    fn add_empty_list(&mut self) -> FactId {
        self.fact_builder.share_expression(PhpExpression::Array(EMPTY_LIST))
    }
}

#[cfg(test)]
mod tests {
    use crate::php_syntax::described_facts::read_facts;

    #[test]
    fn puts_an_item_into_the_list_that_holds_it() {
        let source_text = r"<?php
function search(Repo $repo) {
    $parts = ['where' => ['a'], 'order' => ['b']];
    $parts['where'][] = $repo->text();
    show($parts, $parts['where'], $parts['limit']);
    $parts['order'] = $repo->order();
    $parts['limit']['first'] = 'c';
    show($parts['order'], $parts['limit']);
    $rows = $repo->all();
    $rows[] = $repo->one();
    $rows['x']['y'] = 'z';
    show($rows, $rows['x']);
    $first[] = 'd';
    show($first);
    $_GET['page'] = 1;
    $filters = $_GET;
    $filters['page'] = 1;
    show($filters);
}
";
        assert_eq!(
            read_facts(source_text).list_shown_values(),
            [
                "5 |show(['where', [?, 'a', ?, (Repo)->text()], 'order', [?, 'b']], [?, 'a', ?, (Repo)->text()], []) @search",
                "8 |show((Repo)->order(), ['first', 'c']) @search",
                "12 |show([?, ...(Repo)->all(), ?, (Repo)->one(), 'x', [?, ...[?, ...(Repo)->all(), ?, (Repo)->one()][], 'y', 'z']], [?, ...[?, ...(Repo)->all(), ?, (Repo)->one()][], 'y', 'z']) @search",
                "14 |show([?, 'd']) @search",
                "18 |show(request) @search",
            ]
        );
    }

    #[test]
    fn adds_to_a_long_list_through_a_new_one() {
        // add one item with each statement
        let added_items: String = (0..200)
            .map(|item_index| format!("$list[] = 'item{item_index}';\n"))
            .collect();
        let source_text = format!("<?php\nfunction fill() {{\n$list = [];\n{added_items}show($list);\n}}\n");
        let shown_values = read_facts(&source_text).list_shown_values().join("");
        assert!(shown_values.contains("...[?, 'item0', ?, 'item1'") && shown_values.ends_with("?, 'item199']) @fill"));
    }
}

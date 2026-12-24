//! Finds the methods that can run for a called one. A call on an interface or on a parent runs the method that the
//! class of the object has.

use std::collections::{HashMap, HashSet};

use super::LinkIndex;
use crate::name_table::NO_FACT;
use crate::type_ref::TypeRef;

/// Limits the types that the link asks for their own method: the type of a called method and what extends it.
const MAXIMUM_DESCENDANT_TYPES: usize = 256;

/// Holds what the read knows about its called functions.
#[derive(Debug, Default)]
pub struct RunningMethods {
    /// Lists the methods with a body that can run for each called function.
    pub method_ids: HashMap<u32, Vec<u32>>,
    /// Marks the type that declares each called method.
    owner_types: HashMap<u32, u32>,
}

impl LinkIndex<'_> {
    /// Finds the methods that can run for each called function. A function with no class runs itself.
    pub fn find_running_methods(&self, called_functions: &HashSet<u32>) -> RunningMethods {
        let mut running_methods = RunningMethods::default();
        for called_function in called_functions {
            running_methods
                .method_ids
                .insert(*called_function, vec![*called_function]);
        }

        // list the called methods that each type declares
        let mut declared_methods: HashMap<u32, Vec<u32>> = HashMap::new();
        for (type_id, linked_type) in (0..).zip(&self.linked_types) {
            let own_functions = (linked_type.functions.first_index..).take(linked_type.functions.item_count as usize);
            for called_method in own_functions.filter(|function_id| called_functions.contains(function_id)) {
                running_methods.owner_types.insert(called_method, type_id);
                declared_methods.entry(type_id).or_default().push(called_method);
            }
        }

        // find the method that each type runs for every called method of its own or of its ancestors
        let mut descendant_counts: HashMap<u32, usize> = HashMap::new();
        for (type_id, _) in (0..).zip(&self.linked_types) {
            self.visit_type_and_ancestors(type_id, |visited_type_id, _| {
                let called_methods = declared_methods.get(&visited_type_id)?;
                let descendant_count = descendant_counts.entry(visited_type_id).or_default();
                *descendant_count += 1;

                // ask no further type once the limit is reached
                let requested_methods = called_methods
                    .iter()
                    .filter(|_| *descendant_count <= MAXIMUM_DESCENDANT_TYPES);

                // add the type's own method, or the one that a trait or a parent gives it
                for called_method in requested_methods {
                    let called_function = self.linked_function(*called_method);
                    let called_name =
                        called_function.map_or(NO_FACT, |linked_function| self.lower_name(linked_function.name));
                    let method_ids = running_methods.method_ids.entry(*called_method).or_default();
                    method_ids.extend(self.find_method(type_id, called_name));
                }

                // go on with the types above
                None::<()>
            });
        }

        // keep each method once, because several types can share one. a method with no body runs nothing
        for method_ids in running_methods.method_ids.values_mut() {
            method_ids.sort_unstable();
            method_ids.dedup();
            method_ids.retain(|method_id| !self.abstract_functions.contains(method_id));
        }
        running_methods
    }

    /// Names a called function with its class, such as `OrderRepository->find`.
    pub fn describe_called_function(&self, running_methods: &RunningMethods, called_function: u32) -> String {
        let linked_function = self.linked_function(called_function);
        let function_name = linked_function.map_or("", |linked_function| self.own_name(linked_function.name));
        let owner_type = running_methods.owner_types.get(&called_function);
        let class_name = owner_type.map_or("", |type_id| self.own_class_name(TypeRef::project(*type_id)));

        // return the function's own name alone if it has no class, as a method of an anonymous class
        if class_name.is_empty() {
            return function_name.to_owned();
        }
        format!("{class_name}->{function_name}")
    }
}

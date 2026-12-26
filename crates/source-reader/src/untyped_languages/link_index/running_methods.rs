//! Finds the methods that can run for a called one. A call on an interface or on a parent runs the method that the
//! class of the object has.

use std::collections::{HashMap, HashSet};

use super::{LinkedItems, LinkedType};
use crate::name_table::NO_FACT;
use crate::type_ref::TypeRef;
use crate::untyped_languages::result_safety::FunctionResultSafety;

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

impl LinkedItems<'_> {
    /// Finds the methods that can run for each called function. A function with no class runs itself.
    pub fn find_running_methods(&self, called_functions: &HashSet<u32>) -> RunningMethods {
        let mut running_methods = RunningMethods::default();
        for called_function in called_functions {
            running_methods
                .method_ids
                .insert(*called_function, vec![*called_function]);
        }

        // mark the type that declares each called method
        for (type_id, linked_type) in self.list_types() {
            for called_method in
                list_function_ids(linked_type).filter(|function_id| called_functions.contains(function_id))
            {
                running_methods.owner_types.insert(called_method, type_id);
            }
        }

        // add the methods that can run in place of a called one
        let called_methods = called_functions.iter().copied().collect();
        self.visit_overriding_methods(called_methods, |called_method, running_method| {
            let method_ids = running_methods.method_ids.entry(called_method).or_default();
            method_ids.push(running_method);
        });

        // keep each method once, because several types can share one. a method with no body runs nothing
        for method_ids in running_methods.method_ids.values_mut() {
            method_ids.sort_unstable();
            method_ids.dedup();
            method_ids.retain(|method_id| !self.abstract_functions.contains(method_id));
        }
        running_methods
    }

    /// Joins the result of each method that is safe for a Security check with those of the methods that can run in its
    /// place, because a subclass can return another value.
    pub fn join_overriding_results(&mut self) {
        // find the result of a method. one with no body runs nothing, and one with no safe result makes the joined one
        // unsafe
        let find_method_result = |method_id: u32| {
            let has_body = !self.abstract_functions.contains(&method_id);
            has_body.then(|| self.safe_results.get(&method_id).copied().unwrap_or_default())
        };

        // start with the methods that have no body
        let has_safe_result = |function_id: u32| self.safe_results.contains_key(&function_id);
        let safe_abstract_functions = self
            .abstract_functions
            .iter()
            .copied()
            .filter(|function_id| has_safe_result(*function_id));
        let mut joined_results: HashMap<u32, Option<FunctionResultSafety>> =
            safe_abstract_functions.map(|function_id| (function_id, None)).collect();

        // join the results of the methods that something overrides
        let safe_methods = self.safe_results.keys().copied().collect();
        self.visit_overriding_methods(safe_methods, |called_method, running_method| {
            let joined_result = joined_results
                .entry(called_method)
                .or_insert_with(|| find_method_result(called_method));
            let method_results = joined_result.iter().copied().chain(find_method_result(running_method));
            *joined_result = method_results.reduce(FunctionResultSafety::join_result);
        });

        // replace the results once each of them is joined
        let joined_results = joined_results.into_iter();
        self.safe_results.extend(
            joined_results.map(|(called_method, joined_result)| (called_method, joined_result.unwrap_or_default())),
        );
    }

    /// Calls `visit_method` with each called method and a method that can run in its place. The class of the object can
    /// declare a method itself, or get one from a trait or from a nearer parent.
    fn visit_overriding_methods(&self, mut called_functions: Vec<u32>, mut visit_method: impl FnMut(u32, u32)) {
        // group the called methods by the type that declares them
        called_functions.sort_unstable();
        let mut called_methods: HashMap<u32, Vec<u32>> = HashMap::new();
        for (type_id, linked_type) in self.list_types() {
            let own_methods = list_called_methods(&called_functions, linked_type);
            if own_methods.is_empty() {
                continue;
            }

            // add them to the main part of the type
            let type_methods = called_methods.entry(self.main_type(type_id)).or_default();
            type_methods.extend(own_methods);
        }

        // ask each type below the ones that declare a called method
        let mut descendant_counts: HashMap<u32, usize> = HashMap::new();
        for (type_id, _) in self.list_types() {
            self.visit_type_and_ancestors(type_id, |visited_type_id, _| {
                let called_methods = called_methods
                    .get(&visited_type_id)
                    .filter(|_| visited_type_id != type_id)?;

                // ask no further type once the limit is reached. the declaring type counts too
                let descendant_count = descendant_counts.entry(visited_type_id).or_default();
                *descendant_count += 1;
                let asked_type_count = *descendant_count + usize::from(visited_type_id < type_id);
                if asked_type_count > MAXIMUM_DESCENDANT_TYPES {
                    return None::<()>;
                }

                // find the type's own method, or the one that a trait or a nearer parent gives it
                for called_method in called_methods {
                    let called_name = self.linked_functions.function_name(*called_method as usize);
                    let running_method = self.find_method(type_id, self.name_key(called_name));
                    if let Some(running_method) = running_method.filter(|method_id| method_id != called_method) {
                        visit_method(*called_method, running_method);
                    }
                }

                // go on with the types above
                None
            });
        }
    }

    /// Names a called function with its class, such as `OrderRepository->find`.
    pub fn describe_called_function(&self, running_methods: &RunningMethods, called_function: u32) -> String {
        let linked_function = self.linked_function(called_function);
        let function_name = linked_function.map_or(NO_FACT, |linked_function| linked_function.name);
        let owner_type = running_methods.owner_types.get(&called_function);
        let class_type = owner_type.map_or(TypeRef::NONE, |type_id| TypeRef::project(*type_id));
        self.describe_member(class_type, function_name)
    }
}

/// Lists the called functions that one part of a type declares. The called ones and those of a type are in order.
fn list_called_methods<'called>(called_functions: &'called [u32], linked_type: &LinkedType) -> &'called [u32] {
    let first_function = linked_type.functions.first_index;
    let end_function = first_function + u32::from(linked_type.functions.item_count);
    let first_index = called_functions.partition_point(|function_id| *function_id < first_function);
    let later_functions = &called_functions[first_index..];
    &later_functions[..later_functions.partition_point(|function_id| *function_id < end_function)]
}

/// Lists the functions that one part of a type declares.
fn list_function_ids(linked_type: &LinkedType) -> impl Iterator<Item = u32> {
    (linked_type.functions.first_index..).take(linked_type.functions.item_count as usize)
}

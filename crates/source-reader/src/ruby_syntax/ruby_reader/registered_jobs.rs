//! Marks the code that runs in a job although no class of a library says so. A class with a queue and a class method
//! `perform` is a job of Resque. Delayed Job runs a method later if a macro names it.

use super::RubyReader;
use super::calls::CalledMethod;
use crate::untyped_languages::facts::{AttributeFact, AttributeTarget, EMPTY_LIST, Expression, FactId, to_fact_id};

/// Names the variable in the body of a Resque job that holds the name of its queue.
const QUEUE_VARIABLE: &str = "@queue";

/// Names the class method that runs a Resque job.
const JOB_METHOD: &str = "perform";

/// Marks a Resque job.
const QUEUED_CLASS_MARK: &str = "@queue with self.perform";

/// Names the macro that lets Delayed Job run a method later.
const DELAYING_MACRO: &str = "handle_asynchronously";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Marks the innermost type if it is a job of Resque. The walk still has to be in the body, whose variables hold the
    /// queue.
    pub(super) fn mark_queued_class(&mut self) {
        let Some(open_type) = self.open_types.last().copied() else {
            return;
        };

        // look for both parts of such a job
        let has_queue = self.scoped_variables.find_variable(QUEUE_VARIABLE).is_some();
        let job_method = self.intern_class_method(JOB_METHOD);
        if !has_queue || self.find_own_function(job_method).is_none() {
            return;
        }

        // write the mark at the line of the class
        let type_fact = self.fact_builder.file_facts.types.get(open_type.type_id as usize);
        if let Some(type_line) = type_fact.map(|type_fact| type_fact.line) {
            self.add_type_attribute(QUEUED_CLASS_MARK, EMPTY_LIST, type_line);
        }
    }

    /// Marks the method that a call such as `handle_asynchronously :deliver` names.
    pub(super) fn mark_delayed_method(&mut self, called_method: &CalledMethod<'source, 'tree>) {
        if called_method.method_name != DELAYING_MACRO {
            return;
        }

        // take the name that the code writes
        let file_facts = &self.fact_builder.file_facts;
        let first_argument = file_facts.list_values(called_method.argument_list).first();
        let Some(Expression::Text(method_name)) =
            first_argument.map(|first_argument| file_facts.expression(*first_argument))
        else {
            return;
        };

        // give the mark to the method above the macro
        if let Some(function_id) = self.find_own_function(method_name) {
            let attribute_fact = AttributeFact {
                class_name: self.fact_builder.intern(called_method.method_name),
                argument_list: called_method.argument_list,
                target: AttributeTarget::Function(function_id),
                line: called_method.to_call_line(),
            };
            self.fact_builder.file_facts.attributes.push(attribute_fact);
        }
    }

    /// Finds the last method of the innermost type that has a name.
    fn find_own_function(&self, function_name: FactId) -> Option<FactId> {
        let type_id = self.open_types.last()?.type_id;
        let mut file_functions = self.fact_builder.file_facts.functions.iter();
        let function_index = file_functions
            .rposition(|function_fact| function_fact.owner == type_id && function_fact.name == function_name);
        function_index.map(to_fact_id)
    }
}

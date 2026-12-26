//! Says what the code of a block is from the call that takes the block: a part of the class, a method, or code that the
//! call runs.

use tree_sitter::Node;

use super::blocks::BlockCall;
use super::class_calls::is_callback_macro;
use super::relations::is_relation_macro;
use super::serialized_members::is_member_macro;
use super::{ChildReading, RubyReader};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field};
use crate::untyped_languages::facts::{FactId, NO_FACT};

/// Lists the calls whose block is a part of the class around it.
const CLASS_BODY_MACROS: [&str; 10] = [
    "included",
    "prepended",
    "class_methods",
    SHARING_MACRO,
    "concerning",
    "helpers",
    "nested",
    "nested_attribute",
    "trait",
    "view",
];

/// Names the macro whose options count for each relation in its block.
const SHARING_MACRO: &str = "with_options";

/// Names the macro of a serializer whose block is a part of the class around it unless it takes the row.
const GROUPING_MACRO: &str = "expose";

/// Lists the methods that open a class again for the code of their block.
const REOPENING_METHODS: [&str; 5] = [
    "class_eval",
    "class_exec",
    "module_eval",
    "module_exec",
    OBJECT_EVALUATION,
];

/// Names the method that runs a block on an object, which can be a class too.
const OBJECT_EVALUATION: &str = "instance_eval";

/// Lists the calls whose block handles requests in Sinatra, Grape or Roda.
const ROUTE_MACROS: [&str; 12] = [
    FILTER_MACRO,
    "after",
    "delete",
    "error",
    "get",
    "head",
    "not_found",
    "options",
    "patch",
    "post",
    "put",
    "route",
];

/// Names the call whose block runs before each route and sets instance variables for it.
pub(super) const FILTER_MACRO: &str = "before";

/// Lists the other calls of a class body whose block runs on an object of the class.
const OBJECT_MACROS: [&str; 5] = ["link", "meta", "rescue_from", "resolve", "validate"];

/// Names the call that turns a lambda into a class method.
const SCOPE_MACRO: &str = "scope";

/// Says what the code of a block is.
pub(super) enum BlockCode {
    /// Marks a part of the class around the block.
    ClassBody {
        /// Says whether a `def` in it declares a class method.
        declares_class_methods: bool,
    },
    /// Marks the body of a method.
    Method {
        /// Names the method.
        method_name: FactId,
        /// Marks the object that the method runs on.
        own_value: FactId,
    },
    /// Marks code that the call runs.
    Closure {
        /// Marks the object that a call with no receiver goes to.
        own_value: FactId,
    },
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Finds out what the code of a block is from the call that takes it.
    pub(super) fn find_block_code(&mut self, block_node: Node<'tree>) -> BlockCode {
        let own_value = self.code_context.own_value;
        let Some(block_call) = self.find_block_call(1) else {
            return BlockCode::Closure { own_value };
        };

        // read the block of `base.class_eval do` in the hook of a module
        let own_receiver = block_call
            .receiver
            .filter(|call_receiver| self.names_own_class(call_receiver));
        if own_receiver.is_some() && REOPENING_METHODS.contains(&block_call.method_name) {
            return self.enter_own_class(block_call.method_name);
        }

        // read the block of `Struct.new(:cents) do` as the body of the class that an assignment creates
        let has_new_type = self.open_nodes.iter().rev().nth(1).is_some_and(|outer_node| {
            outer_node.kind == RubyKind::Assignment && outer_node.outer_type_count < self.open_types.len()
        });
        if let Some(call_receiver) = block_call.receiver.filter(|_| own_receiver.is_none()) {
            if has_new_type {
                self.enter_type_body();
                return BlockCode::ClassBody {
                    declares_class_methods: false,
                };
            }
            return self.find_reopened_class(&block_call, &call_receiver);
        }

        // read the block of `lambda` and `proc` by the call that gets the lambda
        let block_call = match block_call.method_name {
            "lambda" | "proc" => self.find_block_call(2).unwrap_or(block_call),
            _ => block_call,
        };
        let named_method = block_call
            .first_argument
            .and_then(|first_argument| self.to_literal_name(first_argument.node));
        match (block_call.method_name, named_method) {
            ("define_method", Some(method_name)) => self.read_method_code(method_name, own_value),
            ("define_singleton_method", Some(method_name)) => self.read_class_method_code(method_name, own_value),
            ("define_method", None) => BlockCode::Closure {
                own_value: self.share_own_object(),
            },
            _ if self.find_route_call().is_some() => BlockCode::Closure {
                own_value: self.share_own_object(),
            },
            _ if !self.is_in_class_body() && own_receiver.is_none() => BlockCode::Closure { own_value },
            (SCOPE_MACRO, Some(method_name)) => self.read_class_method_code(method_name, own_value),
            (macro_name, _) if CLASS_BODY_MACROS.contains(&macro_name) => {
                if macro_name == SHARING_MACRO {
                    self.share_options();
                }
                BlockCode::ClassBody {
                    declares_class_methods: macro_name == "class_methods",
                }
            }
            (GROUPING_MACRO, _) if to_field(block_node, RUBY_FIELDS.parameters).is_none() => BlockCode::ClassBody {
                declares_class_methods: false,
            },
            (macro_name, Some(relation_name)) if is_relation_macro(macro_name) && !self.is_in_serializer() => {
                BlockCode::Closure {
                    own_value: self.read_related_class(block_call.call_node, macro_name, relation_name),
                }
            }
            (macro_name, _) if runs_on_object(macro_name) => BlockCode::Closure {
                own_value: self.share_own_object(),
            },
            _ => BlockCode::Closure { own_value },
        }
    }

    /// Reads the block of `base.class_eval do` in the hook of a module as a part of the module's body. A method in the block
    /// of `base.instance_eval do` is a class method.
    fn enter_own_class(&mut self, method_name: &str) -> BlockCode {
        self.enter_type_body();
        BlockCode::ClassBody {
            declares_class_methods: method_name == OBJECT_EVALUATION,
        }
    }

    /// Reads the block of `Rental.class_eval do` as a part of the class that the call names.
    fn find_reopened_class(
        &mut self,
        block_call: &BlockCall<'source, 'tree>,
        call_receiver: &ChildReading<'tree>,
    ) -> BlockCode {
        let is_reopened_class = REOPENING_METHODS.contains(&block_call.method_name)
            && matches!(call_receiver.kind, RubyKind::Constant | RubyKind::ScopedConstant);
        if !is_reopened_class {
            return BlockCode::Closure {
                own_value: self.code_context.own_value,
            };
        }
        self.reopen_type(call_receiver.node);
        self.enter_type_body();
        BlockCode::ClassBody {
            declares_class_methods: false,
        }
    }

    /// Returns the body of an object's method.
    fn read_method_code(&mut self, method_name: &'source str, own_value: FactId) -> BlockCode {
        if self.code_context.declares_class_methods {
            return self.read_class_method_code(method_name, own_value);
        }
        BlockCode::Method {
            method_name: self.fact_builder.intern(method_name),
            own_value: self.share_own_object(),
        }
    }

    /// Returns the body of a class method.
    fn read_class_method_code(&mut self, method_name: &'source str, own_value: FactId) -> BlockCode {
        BlockCode::Method {
            method_name: self.intern_class_method(method_name),
            own_value,
        }
    }

    /// Finds the call around the walk's position if its block handles a request.
    pub(super) fn find_route_call(&self) -> Option<BlockCall<'source, 'tree>> {
        self.find_block_call(1).filter(|block_call| {
            self.fact_builder.current_function == NO_FACT
                && block_call.receiver.is_none()
                && ROUTE_MACROS.contains(&block_call.method_name)
        })
    }

    /// Returns the name of the function that a route's block is, such as `get /songs`. No call can write such a name,
    /// because it holds a space.
    pub(super) fn intern_route_name(&mut self, route_call: &BlockCall<'source, 'tree>) -> FactId {
        let path_node = route_call.first_argument.map(|first_argument| first_argument.node);
        let route_path = path_node.and_then(|path_node| self.to_literal_name(path_node));
        let route_name = format!("{} {}", route_call.method_name, route_path.unwrap_or_default());
        self.fact_builder.intern(route_name)
    }
}

/// Says whether a call of a class body runs its block on an object of the class.
fn runs_on_object(macro_name: &str) -> bool {
    OBJECT_MACROS.contains(&macro_name) || is_member_macro(macro_name) || is_callback_macro(macro_name)
}

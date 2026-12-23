//! Keeps the type, the function and the loop or lambda around the walk's position. Entering a node opens one of
//! them, and leaving the node returns to the one around it.

use tree_sitter::Node;

use crate::jvm_syntax::fact_builder::FactBuilder;
use crate::jvm_syntax::facts::{FactId, JvmContext, JvmFunction, JvmType, NO_FACT, to_fact_id};

/// Says what the builder returns to when the walk leaves a node.
enum FrameRestore {
    /// Ends a scope of local names.
    Scope,
    /// Ends a type and returns to the type around it.
    Type(FactId),
    /// Ends a function and returns to the function and context around it.
    Function {
        /// Marks the function around the ended function.
        function_id: FactId,
        /// Marks the loop or lambda around the ended function.
        context_id: FactId,
    },
    /// Ends a loop or lambda and returns to the one around it.
    Context(FactId),
}

/// Holds what the builder returns to when the walk leaves one open node.
pub(super) struct WalkFrame {
    /// Identifies the node.
    node_id: usize,
    /// Says what the builder returns to.
    frame_restore: FrameRestore,
}

impl FactBuilder<'_> {
    /// Opens a scope of local names that ends when the walk leaves the node.
    pub fn enter_scope(&mut self, scope_node: Node<'_>) {
        self.local_scopes.push(Vec::new());
        self.walk_frames.push(WalkFrame {
            node_id: scope_node.id(),
            frame_restore: FrameRestore::Scope,
        });
    }

    /// Adds a type and makes it the type around the walk's position.
    pub fn enter_type(&mut self, type_node: Node<'_>, jvm_type: JvmType) -> FactId {
        // add the type with room for the values of its fields
        let type_id = to_fact_id(self.file_facts.types.len());
        self.file_facts.types.push(jvm_type);
        self.type_fields.push(Vec::new());

        // return to the type around this type when the walk leaves the node
        self.walk_frames.push(WalkFrame {
            node_id: type_node.id(),
            frame_restore: FrameRestore::Type(self.current_type),
        });
        self.current_type = type_id;
        type_id
    }

    /// Adds a function and makes it the function around the walk's position, with a scope of its own.
    pub fn enter_function(&mut self, function_node: Node<'_>, jvm_function: JvmFunction) -> FactId {
        // add the function. the walk returns to the function and the context around it
        let function_id = to_fact_id(self.file_facts.functions.len());
        self.file_facts.functions.push(jvm_function);
        self.walk_frames.push(WalkFrame {
            node_id: function_node.id(),
            frame_restore: FrameRestore::Function {
                function_id: self.current_function,
                context_id: self.current_context,
            },
        });

        // start outside every loop. a loop around a declaration does not repeat the function's body
        self.local_scopes.push(Vec::new());
        self.current_function = function_id;
        self.current_context = NO_FACT;
        function_id
    }

    /// Adds a loop or a lambda around the walk's position, with a scope of its own.
    pub fn enter_context(&mut self, context_node: Node<'_>, mut jvm_context: JvmContext) -> FactId {
        // add the loop or lambda inside the one around the position, with the number of uses so far
        jvm_context.parent = self.current_context;
        let context_id = to_fact_id(self.file_facts.contexts.len());
        self.file_facts.contexts.push(jvm_context);
        self.first_use_places.push(self.file_facts.uses.len());
        self.walk_frames.push(WalkFrame {
            node_id: context_node.id(),
            frame_restore: FrameRestore::Context(self.current_context),
        });

        // keep the names that the loop or lambda declares to its body
        self.local_scopes.push(Vec::new());
        self.current_context = context_id;
        context_id
    }

    /// Ends what the node opened and returns to what was around the node.
    pub fn leave_node(&mut self, node: Node<'_>) {
        let node_id = node.id();
        while let Some(walk_frame) = self.walk_frames.pop_if(|walk_frame| walk_frame.node_id == node_id) {
            self.restore_frame(walk_frame.frame_restore);
        }
    }

    /// Ends what one frame opened.
    fn restore_frame(&mut self, frame_restore: FrameRestore) {
        // end the scope of local names that every frame but a type's opened
        if !matches!(frame_restore, FrameRestore::Type(_)) {
            self.local_scopes.pop();
        }

        // return to the type, the function and the loop or lambda around the ended one
        match frame_restore {
            FrameRestore::Scope => {}
            FrameRestore::Type(type_id) => self.current_type = type_id,
            FrameRestore::Function {
                function_id,
                context_id,
            } => {
                self.current_function = function_id;
                self.current_context = context_id;
            }
            FrameRestore::Context(context_id) => self.current_context = context_id,
        }
    }

    /// Marks the loop around the walk's position as a loop over fixed numbers.
    pub fn set_literal_source(&mut self) {
        if let Some(jvm_context) = self.file_facts.contexts.get_mut(self.current_context as usize) {
            jvm_context.has_literal_source = true;
        }
    }

    /// Sets the expression that the loop or lambda around the walk's position works on.
    pub fn set_context_receiver(&mut self, expression_id: FactId) {
        if let Some(jvm_context) = self.file_facts.contexts.get_mut(self.current_context as usize) {
            jvm_context.receiver = expression_id;
        }
    }

    /// Moves what the walk read since the loop around its position opened out of the loop. The collection of a
    /// `for` loop and the first part of a counting loop run once, before the loop.
    pub fn leave_loop_start(&mut self) {
        // find the loop or lambda around the loop
        let loop_context = self.current_context;
        let loop_place = loop_context as usize;
        let open_loop = self.file_facts.contexts.get(loop_place);
        let Some(outer_context) = open_loop.map(|jvm_context| jvm_context.parent) else {
            return;
        };

        // move the uses that the walk read since the loop opened to the context around the loop
        let first_use_place = self.first_use_places.get(loop_place).copied().unwrap_or(usize::MAX);
        for jvm_use in self.file_facts.uses.iter_mut().skip(first_use_place) {
            if jvm_use.context == loop_context {
                jvm_use.context = outer_context;
            }
        }

        // a lambda inside that part sits beside the loop, not inside it
        for jvm_context in self.file_facts.contexts.iter_mut().skip(loop_place + 1) {
            if jvm_context.parent == loop_context {
                jvm_context.parent = outer_context;
            }
        }
    }

    /// Marks every loop and lambda around the walk's position as one that waits for the work it started.
    pub fn mark_awaited(&mut self) {
        let mut context_id = self.current_context;
        while let Some(jvm_context) = self.file_facts.contexts.get_mut(context_id as usize) {
            jvm_context.is_awaited = true;
            context_id = jvm_context.parent;
        }
    }
}

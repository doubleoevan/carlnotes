//! Reads the calls that start a program. A shell runs the command of some of them as code, and the reader keeps only the
//! text that the shell gets.

use super::blocks::BlockCall;
use super::calls::CalledMethod;
use super::texts::SHELL_FUNCTION;
use super::{ChildReading, RubyReader};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::ruby_text::to_unquoted_text;
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, Expression, FactId, UNKNOWN_EXPRESSION};
use tree_sitter::Node;

/// Lists the programs that run a text as a command.
const SHELL_NAMES: [&str; 6] = ["ash", "bash", "dash", "ksh", "sh", "zsh"];

/// Limits the words of a command. The list that reaches the limit is read to its end.
const MAXIMUM_COMMAND_WORDS: usize = 128;

/// Names the argument that holds what a program reads from its input.
const INPUT_ARGUMENT: &str = "stdin_data";

/// Lists the words in the name of a value that holds the variables of an environment.
const ENVIRONMENT_WORDS: [&str; 2] = ["env", "environment"];

/// Lists the methods that return the variables of an environment.
const HASH_METHODS: [&str; 2] = ["merge", "to_h"];

/// Starts the name of each method that opens the input of a program.
const OPENING_START: &str = "popen";

/// Starts a text that `open` runs as a command.
const COMMAND_SIGN: char = '|';

/// Shows a word that the code does not write.
const UNKNOWN_WORD: &str = "?";

/// Says how a method takes its command.
#[derive(Clone, Copy)]
enum CommandForm {
    /// Takes each word as an argument of its own. A single text goes to a shell.
    Words,
    /// Takes a text for a shell or a list of words as the first argument.
    FirstArgument,
    /// Takes such a text or such a list in each argument.
    EachArgument,
    /// Opens a file, or runs a text that starts with the sign of a command.
    File,
}

/// Holds the arguments of a call that starts a program.
#[derive(Default)]
struct CommandArguments<'source> {
    /// Lists the values of the command.
    command_values: Vec<FactId>,
    /// Lists the named arguments and the block.
    other_arguments: Vec<FactId>,
    /// Holds what the program reads from its input.
    program_input: Option<FactId>,
    /// Holds the first text that the code writes.
    written_text: &'source str,
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Writes down a call that starts a program. Its first argument is what a shell runs, or the list of the words if no
    /// shell reads them. Returns nothing for any other call.
    pub(super) fn add_process_call(
        &mut self,
        class_name: &str,
        object_value: FactId,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        let command_form = find_command_form(class_name, called_method.method_name)?;
        let command_arguments = self.list_command_arguments(child_readings);
        let command_values = &command_arguments.command_values[..];
        let command_value = match command_form {
            CommandForm::Words => self.read_command(command_values, &command_arguments),
            CommandForm::FirstArgument => self.read_command(command_values.get(..1)?, &command_arguments),

            // join the texts of all commands
            CommandForm::EachArgument => {
                let mut shell_texts = Vec::new();
                for command_value in command_values {
                    let shell_text = self.read_command(&[*command_value], &command_arguments);
                    let is_word_list = matches!(self.expression(shell_text), Expression::Array(_));
                    shell_texts.extend((!is_word_list).then_some(shell_text));
                }

                // a shell runs one text after the other
                self.fact_builder.join_values(&shell_texts)
            }

            // run the text of `open("|ls")` like one in backticks
            CommandForm::File => {
                let command_text = *command_values.first()?;
                let is_command = command_arguments.written_text.starts_with(COMMAND_SIGN);
                return is_command.then(|| {
                    let argument_list = self.fact_builder.file_facts.add_list(&[command_text]);
                    self.add_function_call(&CalledMethod {
                        method_name: SHELL_FUNCTION,
                        argument_list,
                        ..*called_method
                    })
                });
            }
        };

        // put the command in front of the other arguments
        let mut argument_values = vec![command_value];
        argument_values.extend(&command_arguments.other_arguments);
        let process_call = CalledMethod {
            argument_list: self.fact_builder.file_facts.add_list(&argument_values),
            ..*called_method
        };
        let call_value = match class_name {
            "" => self.add_function_call(&process_call),
            _ => self.add_method_call(object_value, &process_call),
        };

        // remember a shell that the code writes to later
        if called_method.method_name.starts_with(OPENING_START) && self.starts_shell(command_values, &command_arguments)
        {
            self.open_shell = self.expression(call_value);
        }
        Some(call_value)
    }

    /// Remembers the first parameter of a block as a shell's input if the call around the block opens one, as
    /// `IO.popen("sh", "w") { |shell| … }` does.
    pub(super) fn keep_open_shell(&mut self, block_call: &BlockCall<'source, 'tree>, closure_id: FactId) {
        if !block_call.method_name.starts_with(OPENING_START) {
            return;
        }

        // look for a shell in the command
        let first_argument = block_call.first_argument;
        let opens_shell = first_argument.is_some_and(|child_reading| {
            let command_text = to_unquoted_text(self.node_text(child_reading.node));
            child_reading.kind == RubyKind::Text && is_shell_command(command_text.split_whitespace())
        });
        if opens_shell {
            self.open_shell = Expression::ClosureParameter {
                context_id: closure_id,
                parameter_index: 0,
            };
        }
    }

    /// Writes down a text that the code sends to an open shell, as `shell.puts(command)` does.
    pub(super) fn add_sent_command(
        &mut self,
        object_value: FactId,
        called_method: &CalledMethod<'source, 'tree>,
    ) -> Option<FactId> {
        let is_open_shell = object_value != UNKNOWN_EXPRESSION && self.expression(object_value) == self.open_shell;
        is_open_shell.then(|| {
            self.add_function_call(&CalledMethod {
                method_name: SHELL_FUNCTION,
                ..*called_method
            })
        })
    }

    /// Lists the arguments of a call that starts a program.
    fn list_command_arguments(&mut self, child_readings: &[ChildReading<'tree>]) -> CommandArguments<'source> {
        let mut command_arguments = CommandArguments::default();
        for child_reading in child_readings {
            if child_reading.field != 0 && child_reading.field != RUBY_FIELDS.block {
                continue;
            }

            // keep the first text of the code
            let first_text = find_first_text(child_reading.node).filter(|_| command_arguments.written_text.is_empty());
            if let Some(text_node) = first_text {
                command_arguments.written_text = to_unquoted_text(self.node_text(text_node));
            }

            // tell the words from the options and the block
            let argument_value = self.child_value(child_reading);
            match self.expression(argument_value) {
                Expression::NamedArgument {
                    argument_name,
                    argument_value: program_input,
                } => {
                    let is_program_input = self.fact_builder.name_text(argument_name) == INPUT_ARGUMENT;
                    let program_input = is_program_input.then_some(program_input);
                    command_arguments.program_input = command_arguments.program_input.or(program_input);
                    command_arguments.other_arguments.push(argument_value);
                }

                // keep a block apart from the words
                _ if child_reading.field != 0 || child_reading.kind == RubyKind::BlockArgument => {
                    command_arguments.other_arguments.push(argument_value);
                }

                // leave out the environment in front of the words
                _ if command_arguments.command_values.is_empty()
                    && self.is_environment(child_reading, argument_value) => {}
                _ => command_arguments.command_values.push(argument_value),
            }
        }
        command_arguments
    }

    /// Says whether the first argument of a command holds the variables of its environment: a written hash, a hash that a
    /// call such as `ENV.to_h.merge(settings)` returns, or a name such as `env` and `build_environment`.
    fn is_environment(&self, argument_child: &ChildReading<'tree>, argument_value: FactId) -> bool {
        if let Expression::Array(item_list) = self.expression(argument_value) {
            let first_key = self.fact_builder.file_facts.list_values(item_list).first();
            return first_key.is_none_or(|first_key| *first_key != UNKNOWN_EXPRESSION);
        }

        // read the name of any other value
        let method_node = to_field(argument_child.node, RUBY_FIELDS.method);
        let own_name = self.node_text(method_node.unwrap_or(argument_child.node));
        match argument_child.kind {
            RubyKind::Call if HASH_METHODS.contains(&own_name) => true,
            RubyKind::Call | RubyKind::Constant | RubyKind::Identifier | RubyKind::InstanceVariable => {
                let mut name_words = own_name.trim_start_matches('@').split('_');
                name_words.any(|name_word| ENVIRONMENT_WORDS.contains(&name_word.to_ascii_lowercase().as_str()))
            }
            _ => false,
        }
    }

    /// Returns the text of a command that a shell runs, or the list of its words if the program starts without one.
    fn read_command(&mut self, command_values: &[FactId], command_arguments: &CommandArguments<'source>) -> FactId {
        let (command_words, is_word_list) = self.list_command_words(command_values);
        if self.starts_shell(&command_words, command_arguments) {
            return command_arguments.program_input.unwrap_or(CONSTANT_EXPRESSION);
        }

        // take the text after the option of `sh -c`, wherever the shell stands
        let is_program_word = |word_value: &&FactId| !is_shell_name(self.command_word_text(**word_value));
        let mut later_words = command_words.iter().skip_while(is_program_word);
        let has_command_option = later_words.any(|word_value| {
            let option_text = self.command_word_text(*word_value);
            option_text.starts_with('-') && !option_text.starts_with("--") && option_text.contains('c')
        });

        // the text is the word after the option
        if has_command_option {
            return later_words.next().copied().unwrap_or(CONSTANT_EXPRESSION);
        }

        // give a single text to a shell
        match command_words[..] {
            [command_text] if !is_word_list => command_text,
            _ => {
                let array_items = command_words
                    .iter()
                    .flat_map(|word_value| [UNKNOWN_EXPRESSION, *word_value]);
                self.fact_builder.add_array(&array_items.collect::<Vec<_>>())
            }
        }
    }

    /// Lists the words of a command with the ones in a list or after a `*`, and says whether they always start a
    /// program with no shell. The settings of the environment are left out.
    fn list_command_words(&self, command_values: &[FactId]) -> (Vec<FactId>, bool) {
        let file_facts = &self.fact_builder.file_facts;
        let mut command_words = Vec::new();
        let mut is_word_list = false;
        for command_value in command_values {
            if command_words.len() >= MAXIMUM_COMMAND_WORDS {
                break;
            }

            // look at the list after a `*`
            let (list_value, is_single_list) = match file_facts.expression(*command_value) {
                Expression::Spread(list_value) => (list_value, false),
                _ => (*command_value, true),
            };
            match self.list_written_words(list_value) {
                // a list with a word is a list of words, and so is one that grows
                Some(written_words) => {
                    let is_growing_list = matches!(file_facts.expression(list_value), Expression::AppendedList { .. });
                    is_word_list |= is_growing_list || is_single_list && !written_words.is_empty();
                    command_words.extend(written_words);
                }

                // count a list that the code does not write as several words
                None => {
                    is_word_list |= !is_single_list;
                    command_words.push(*command_value);
                }
            }
        }
        (command_words, is_word_list)
    }

    /// Lists the words of a list that the code writes, with the ones that it adds later. Returns nothing for any other
    /// value.
    fn list_written_words(&self, list_value: FactId) -> Option<Vec<FactId>> {
        let mut added_words = Vec::new();
        let mut earlier_value = list_value;
        while let Expression::AppendedList {
            earlier_list,
            added_item,
        } = self.expression(earlier_value)
        {
            added_words.push(added_item);
            earlier_value = earlier_list;
        }
        let Expression::Array(item_list) = self.expression(earlier_value) else {
            return None;
        };

        // leave out the settings of the environment, which have a key
        let (item_pairs, _) = self.fact_builder.file_facts.list_values(item_list).as_chunks::<2>();
        let word_pairs = item_pairs
            .iter()
            .filter(|[item_key, _]| *item_key == UNKNOWN_EXPRESSION);
        let first_words = word_pairs.map(|[_, word_value]| *word_value);
        Some(first_words.chain(added_words.into_iter().rev()).collect())
    }

    /// Says whether a command is a shell that reads its input, such as `bash` and `sh -s`.
    fn starts_shell(&self, command_words: &[FactId], command_arguments: &CommandArguments<'source>) -> bool {
        match *command_words {
            [CONSTANT_EXPRESSION] => is_shell_command(command_arguments.written_text.split_whitespace()),
            _ => is_shell_command(
                command_words
                    .iter()
                    .map(|word_value| self.command_word_text(*word_value)),
            ),
        }
    }

    /// Returns the text of a word that the code writes.
    fn command_word_text(&self, word_value: FactId) -> &str {
        match self.expression(word_value) {
            Expression::Text(known_text) => self.fact_builder.name_text(known_text),
            _ => UNKNOWN_WORD,
        }
    }

    /// Returns what a value is made of.
    fn expression(&self, given_value: FactId) -> Expression {
        self.fact_builder.file_facts.expression(given_value)
    }
}

/// Finds the text that a value starts with, which is the value itself or the first part of `"|" + command`.
fn find_first_text(value_node: Node<'_>) -> Option<Node<'_>> {
    let mut first_node = value_node;
    while to_ruby_kind(first_node) == RubyKind::Binary {
        first_node = to_field(first_node, RUBY_FIELDS.left)?;
    }
    (to_ruby_kind(first_node) == RubyKind::Text).then_some(first_node)
}

/// Finds how a method takes the command of the program that it starts.
fn find_command_form(class_name: &str, method_name: &str) -> Option<CommandForm> {
    match (class_name, method_name) {
        ("" | "PTY" | "Process", "exec" | "getpty" | "spawn" | "system")
        | ("Open3", "capture2" | "capture2e" | "capture3" | "popen2" | "popen2e" | "popen3") => {
            Some(CommandForm::Words)
        }
        ("IO", "popen") => Some(CommandForm::FirstArgument),
        ("Open3", "pipeline" | "pipeline_r" | "pipeline_rw" | "pipeline_start" | "pipeline_w") => {
            Some(CommandForm::EachArgument)
        }
        ("", "open") | ("IO", "binread" | "foreach" | "read" | "readlines") => Some(CommandForm::File),
        _ => None,
    }
}

/// Says whether the words of a command start a shell that reads its input, because no word names a file or a command.
fn is_shell_command<'word>(mut command_words: impl Iterator<Item = &'word str>) -> bool {
    command_words.next().is_some_and(is_shell_name)
        && command_words.all(|command_word| command_word.starts_with('-') && !command_word.contains('c'))
}

/// Says whether a word names a shell, with or without its folder.
fn is_shell_name(program_text: &str) -> bool {
    let program_name = program_text.rsplit('/').next();
    program_name.is_some_and(|program_name| SHELL_NAMES.contains(&program_name))
}

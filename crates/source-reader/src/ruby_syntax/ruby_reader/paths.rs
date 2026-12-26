//! Reads the calls that build the path of a file, and those that read or change the file behind a path.

use super::calls::CalledMethod;
use super::{ChildReading, RubyReader};
use crate::untyped_languages::fact_builder::texts::TextPart;
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, EMPTY_LIST, Expression, FactId, NO_FACT};

/// Names the function that stands for the folder of a Rails application.
pub(crate) const PROJECT_FOLDER_FUNCTION: &str = "Rails.root";

/// Names the class of a path.
pub(super) const PATH_CLASS: &str = "Pathname";

/// Separates the folders of a path.
const PATH_SEPARATOR: &str = "/";

/// Goes from a file to its folder at the end of a path.
const PARENT_FOLDER_PATH: &str = "/..";

/// Names the method that adds names to a folder. A list joins its items with it.
const JOIN_METHOD: &str = "join";

/// Names the method of a path that removes its file.
const DELETING_METHOD: &str = "delete";

/// Lists the methods of a path that read or change its file or its folder. A text has none of them.
const FILE_METHODS: [&str; 16] = [
    "binread",
    "binwrite",
    "children",
    "each_child",
    "entries",
    "glob",
    "mkdir",
    "mkpath",
    "open",
    "read",
    "readlines",
    "rename",
    "rmdir",
    "rmtree",
    "unlink",
    "write",
];

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the path that a method of a class builds, or nothing for any other call.
    pub(super) fn find_built_path(
        &mut self,
        class_name: &str,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        if !matches!(class_name, "File" | "Rails" | PATH_CLASS) {
            return None;
        }

        // read the methods that return a path
        let file_facts = &self.fact_builder.file_facts;
        let argument_values = file_facts.list_values(called_method.argument_list).to_vec();
        match (class_name, called_method.method_name, &argument_values[..]) {
            ("Rails", "root", []) => Some(self.add_project_folder()),
            ("Rails", "public_path", []) => {
                let project_folder = self.add_project_folder();
                let public_folder = self.fact_builder.add_text("/public");
                Some(self.fact_builder.join_values(&[project_folder, public_folder]))
            }

            // join the parts with a separator
            ("File", "join", [_, ..]) => {
                let path_parts = self.list_path_parts(child_readings);
                Some(self.fact_builder.join_text_parts(&path_parts))
            }

            // take a path from the folder that the second argument names
            ("File", "expand_path" | "absolute_path", [relative_path, base_folder]) => {
                let path_separator = self.fact_builder.add_text(PATH_SEPARATOR);
                let path_values = [*base_folder, path_separator, *relative_path];
                Some(self.fact_builder.join_values(&path_values))
            }

            // keep the text of a path that names the same file, and go up from it
            ("File", "expand_path" | "absolute_path" | "realpath", [file_path]) => Some(*file_path),
            (PATH_CLASS, "new", [file_path]) => Some(self.add_path_value(*file_path)),
            ("File", "dirname", [file_path]) => {
                let parent_folder = self.fact_builder.add_text(PARENT_FOLDER_PATH);
                Some(self.fact_builder.join_values(&[*file_path, parent_folder]))
            }
            _ => None,
        }
    }

    /// Returns the longer path of `Rails.root.join(name)`, or the call that reads or changes the file behind a path.
    pub(super) fn find_path_value(
        &mut self,
        object_value: FactId,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        // a path's `delete` gets no argument and removes the file. a text has a `delete` too, which always gets the
        // characters to take out
        let method_name = called_method.method_name;
        let is_file_method = FILE_METHODS.contains(&method_name)
            || method_name == DELETING_METHOD && called_method.argument_list == EMPTY_LIST;
        if !is_file_method && method_name != JOIN_METHOD {
            return None;
        }

        // read or change the file of a path
        let is_path = self.holds_path(object_value) || self.is_longer_path(object_value);
        if is_file_method {
            return is_path.then(|| self.add_file_call(object_value, called_method));
        }

        // go on from a folder. a text has no `join`, so a text here is the start of a path
        (is_path || self.holds_text(object_value)).then(|| {
            let later_parts = self.list_path_parts(child_readings);
            self.join_path(object_value, later_parts)
        })
    }

    /// Returns the value of `Pathname.new(name)`, which is a path even if nothing is known of the name.
    pub(super) fn add_path_value(&mut self, given_value: FactId) -> FactId {
        let is_known =
            given_value == CONSTANT_EXPRESSION || self.holds_path(given_value) || self.holds_text(given_value);

        // only Security asks for paths, and the text would hide the class of the name
        if is_known || !self.trusts_checks {
            return given_value;
        }

        // a text with one part stands for the path
        let part_list = self.fact_builder.file_facts.add_list(&[given_value]);
        self.fact_builder.add_expression(Expression::Joined(part_list))
    }

    /// Says whether a value is an unknown folder with a name after it that the code does not write out, as in
    /// `folder.join(name)`. A list gives a text, which has no method for files. A query joins a table, which the code
    /// names or gives with a condition.
    pub(super) fn is_longer_path(&self, given_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let is_changing_name = |argument_value: &FactId| !file_facts.expression(*argument_value).is_written();
        let is_condition = |argument_value: &FactId| {
            let argument_expression = file_facts.expression(*argument_value);
            matches!(
                argument_expression,
                Expression::NamedArgument { .. } | Expression::Array(_) | Expression::Closure(_)
            )
        };

        // look for a call that joins one
        self.holds_expression(given_value, |value_expression| {
            let Expression::Call {
                object_value,
                method_name,
                argument_list,
            } = value_expression
            else {
                return false;
            };

            // want a name that the code does not write out, and no condition of a query
            let argument_values = file_facts.list_values(argument_list);
            self.fact_builder.name_text(method_name) == JOIN_METHOD
                && argument_values.iter().any(is_changing_name)
                && !argument_values.iter().any(is_condition)
                && !self.holds_own_list(object_value)
        })
    }

    /// Says whether a value is a list that the code writes, or a constant of the file that holds one.
    fn holds_own_list(&self, given_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let is_list = |list_value: FactId| matches!(file_facts.expression(list_value), Expression::Array(_));
        match file_facts.expression(given_value) {
            Expression::ConstantName { constant_name, .. } => {
                let mut own_constants = file_facts.constants.iter();
                own_constants.any(|constant_fact| constant_fact.name == constant_name && is_list(constant_fact.value))
            }
            _ => is_list(given_value),
        }
    }

    /// Returns the path that goes on from a folder.
    pub(super) fn join_path(&mut self, folder_value: FactId, later_parts: Vec<TextPart<'source>>) -> FactId {
        let folder_part = TextPart {
            value: folder_value,
            source_text: "",
            has_known_text: false,
        };
        let mut path_parts = vec![folder_part, self.read_known_part(PATH_SEPARATOR)];
        path_parts.extend(later_parts);
        self.fact_builder.join_text_parts(&path_parts)
    }

    /// Writes down `Rails.root.join(name).read` as `Pathname.read(path)`, because the path is the value of the object.
    fn add_file_call(&mut self, path_value: FactId, called_method: &CalledMethod<'source, 'tree>) -> FactId {
        let path_class = Expression::ConstantName {
            constant_name: self.fact_builder.intern(PATH_CLASS),
            namespace_name: NO_FACT,
        };
        let class_value = self.fact_builder.share_expression(path_class);

        // put the path before the arguments
        let mut argument_values = vec![path_value];
        argument_values.extend(self.fact_builder.file_facts.list_values(called_method.argument_list));
        let argument_list = self.fact_builder.file_facts.add_list(&argument_values);
        let file_call = CalledMethod {
            argument_list,
            ..*called_method
        };
        self.add_method_call(class_value, &file_call)
    }

    /// Lists the arguments of a call as the parts of a path, with a separator between two of them.
    fn list_path_parts(&mut self, child_readings: &[ChildReading<'tree>]) -> Vec<TextPart<'source>> {
        let mut path_parts = Vec::new();
        for child_reading in child_readings.iter().filter(|child_reading| child_reading.field == 0) {
            if !path_parts.is_empty() {
                path_parts.push(self.read_known_part(PATH_SEPARATOR));
            }

            // add the part itself
            path_parts.push(self.read_text_part(child_reading));
        }
        path_parts
    }

    /// Returns the value that stands for the folder of a Rails application.
    pub(super) fn add_project_folder(&mut self) -> FactId {
        let project_folder = Expression::FunctionCall {
            function_name: self.fact_builder.intern(PROJECT_FOLDER_FUNCTION),
            namespace_name: NO_FACT,
            argument_list: EMPTY_LIST,
        };
        self.fact_builder.share_expression(project_folder)
    }

    /// Says whether a value is the start of a path, or a constant of the file that holds one.
    pub(super) fn holds_path(&self, given_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::ConstantName { constant_name, .. } = file_facts.expression(given_value) else {
            return self.is_path_start(given_value);
        };

        // look for the value of the constant
        let mut own_constants = file_facts.constants.iter();
        own_constants
            .any(|constant_fact| constant_fact.name == constant_name && self.is_path_start(constant_fact.value))
    }

    /// Says whether a value is the own folder, the own file, the folder of the project or a longer path.
    fn is_path_start(&self, given_value: FactId) -> bool {
        self.holds_expression(given_value, |value_expression| match value_expression {
            Expression::OwnFolder | Expression::OwnPath | Expression::Joined(_) => true,
            Expression::FunctionCall { function_name, .. } => {
                self.fact_builder.name_text(function_name) == PROJECT_FOLDER_FUNCTION
            }
            _ => false,
        })
    }
}

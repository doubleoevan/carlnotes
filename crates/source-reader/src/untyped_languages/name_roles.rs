//! Says what the classes, the methods, the functions and the attributes of the rule lists do.

use crate::untyped_languages::value_types::ValueKind;

/// Says what a class is to the checks. A class of the selection has the roles of every class that it extends.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct ClassRoles(u32);

impl ClassRoles {
    /// Marks a model, whose objects are rows.
    pub const MODEL: Self = Self(1);
    /// Marks an entity whose rows a repository reads.
    pub const ENTITY: Self = Self(1 << 1);
    /// Marks a query.
    pub const QUERY: Self = Self(1 << 2);
    /// Marks a relation to one row.
    pub const ONE_RELATION: Self = Self(1 << 3);
    /// Marks a relation to many rows.
    pub const MANY_RELATION: Self = Self(1 << 4);
    /// Marks a type of many rows.
    pub const COLLECTION: Self = Self(1 << 5);
    /// Marks a repository.
    pub const REPOSITORY: Self = Self(1 << 6);
    /// Marks an entity manager.
    pub const ENTITY_MANAGER: Self = Self(1 << 7);
    /// Marks a type that starts a query for a table with no model.
    pub const STARTS_TABLE_QUERY: Self = Self(1 << 8);
    /// Marks a facade.
    pub const FACADE: Self = Self(1 << 9);
    /// Marks a type that knows the signed-in user.
    pub const SIGNED_IN_USER: Self = Self(1 << 10);
    /// Marks a class whose code changes the tables of a database or fills them for development or for tests.
    pub const SETS_UP_DATABASE: Self = Self(1 << 11);
    /// Marks a class whose code runs outside a request.
    pub const BACKGROUND: Self = Self(1 << 12);
    /// Marks a class whose code runs on a queue.
    pub const WORKER: Self = Self(1 << 13);
    /// Marks a serializer, which writes a row as JSON. Laravel calls one an API resource.
    pub const RESOURCE: Self = Self(1 << 14);
    /// Marks a type of many models.
    pub const MODEL_COLLECTION: Self = Self(1 << 15);

    /// Marks a type that holds what a visitor sent.
    pub const REQUEST: Self = Self(1 << 16);
    /// Marks a type that keeps each loaded model in a property with the model's name.
    pub const LOADS_MODELS: Self = Self(1 << 17);
    /// Marks a type that handles requests.
    pub const CONTROLLER: Self = Self(1 << 18);
    /// Marks a controller of a command line, which gets no request.
    pub const CONSOLE_CONTROLLER: Self = Self(1 << 19);
    /// Marks a type that reads the rows of one table and has the table's name.
    pub const TABLE_CLASS: Self = Self(1 << 20);
    /// Marks a component whose public properties a browser can set.
    pub const BROWSER_COMPONENT: Self = Self(1 << 21);
    /// Marks a module whose methods are class methods of the types that extend it.
    pub const CLASS_MODULE: Self = Self(1 << 22);

    /// Says whether a class has one of the roles.
    pub fn has(self, wanted_roles: Self) -> bool {
        self.0 & wanted_roles.0 != 0
    }

    /// Returns the roles of both.
    pub fn join(self, other_roles: Self) -> Self {
        Self(self.0 | other_roles.0)
    }
}

/// Says what a library's method returns for the value that it is called on.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum MethodResult {
    /// Marks a method with no known result.
    #[default]
    Unknown,
    /// Returns the same query or the same rows.
    SameValue,
    /// Returns the same value with the relations that the arguments name.
    LoadsRelations,
    /// Returns the same relation. Each of its rows brings the row that the relation starts at.
    LoadsParent,
    /// Returns the same query with a joined relation. Only a select of its alias loads the relation.
    JoinsRelation,
    /// Returns the same query with the joined relations whose aliases the arguments name.
    SelectsAlias,
    /// Returns the same query for the entity that the first argument names.
    NamesEntity,
    /// Returns the same query with a limit.
    LimitsRows,
    /// Returns every row.
    Rows,
    /// Returns some of the rows or reads them in batches.
    LimitedRows,
    /// Returns every row one by one and loads no relation.
    RowsWithoutRelations,
    /// Returns one row.
    Row,
    /// Reads every row and returns one of them.
    RowOfRows,
    /// Reads every row and returns another value.
    ValueOfRows,
    /// Returns a query.
    Query,
    /// Returns a repository.
    Repository,
    /// Returns no row.
    OtherValue,
}

impl MethodResult {
    /// Says whether the method reads every row of a query into a list.
    pub fn reads_every_row(self) -> bool {
        matches!(self, Self::Rows | Self::RowOfRows | Self::ValueOfRows)
    }
}

/// Names the kinds of value on which a method runs a query.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct QueriedValues(u8);

impl QueriedValues {
    /// Marks a query or the class of a model.
    pub const QUERY: Self = Self(1);
    /// Marks one row.
    pub const ROW: Self = Self(1 << 1);
    /// Marks many rows.
    pub const ROWS: Self = Self(1 << 2);
    /// Marks a repository.
    pub const REPOSITORY: Self = Self(1 << 3);
    /// Marks an entity manager.
    pub const ENTITY_MANAGER: Self = Self(1 << 4);
    /// Marks a relation whose rows came with their owner.
    pub const LOADED_RELATION: Self = Self(1 << 5);

    /// Says whether a kind of value is among them.
    pub fn has(self, queried_value: Self) -> bool {
        self.0 & queried_value.0 != 0
    }

    /// Adds a kind of value.
    pub fn add(&mut self, queried_value: Self) {
        self.0 |= queried_value.0;
    }

    /// Removes a kind of value.
    pub fn remove(&mut self, queried_value: Self) {
        self.0 &= !queried_value.0;
    }
}

/// Says what a closure gets from the method that calls it.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum ClosureInput {
    /// Marks a method that says nothing about its closure.
    #[default]
    Unknown,
    /// Gives the closure each element in turn.
    EachElement,
    /// Gives the closure the result so far and then each element in turn.
    ResultAndElement,
    /// Gives the closure many rows at a time.
    Batch,
    /// Gives the closure the query itself.
    SameValue,
}

/// Says what a method does on each kind of value. A name such as `get` returns rows of a query and one of many rows.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct MethodRoles {
    /// Says what the method returns for a query.
    pub result_on_query: MethodResult,
    /// Says what the method returns for a query if it gets a block, which reads every row.
    pub result_with_block: MethodResult,
    /// Says what the method returns for one row.
    pub result_on_row: MethodResult,
    /// Says what the method returns for many rows.
    pub result_on_rows: MethodResult,
    /// Says what the method returns for a repository.
    pub result_on_repository: MethodResult,
    /// Says what the method returns for an entity manager.
    pub result_on_entity_manager: MethodResult,
    /// Names the kinds of value on which the method runs a query.
    pub queried_values: QueriedValues,
    /// Says whether the method only starts a query if it gets no argument.
    pub can_start_query_without_arguments: bool,
    /// Says whether the method returns several rows if it gets their number, as `first(5)` does.
    pub takes_row_count: bool,
    /// Says whether every class has the method, so that it starts no query on the class of a model.
    pub belongs_to_every_class: bool,
    /// Says whether only a query has the method, so that the call before it on the class of a model returns a query.
    pub belongs_to_queries_alone: bool,
    /// Says whether the method returns what its closure returns for each element.
    pub returns_closure_results: bool,
    /// Holds the relation that the method declares inside a model.
    pub relation_kind: ValueKind,
    /// Says what the method's closure gets.
    pub closure_input: ClosureInput,
    /// Says whether the method returns an object of the class that it gets.
    pub is_container_method: bool,
    /// Says whether the method starts a query for a table with no model.
    pub is_table_method: bool,
    /// Says whether the method returns the signed-in user.
    pub is_signed_in_user_method: bool,
}

impl MethodRoles {
    /// Says what the method returns for a query. A block can change it, as in `select { |order| order.late? }`.
    pub fn find_query_result(self, has_block: bool) -> MethodResult {
        match self.result_with_block {
            MethodResult::Unknown => self.result_on_query,
            result_with_block if has_block => result_with_block,
            _ => self.result_on_query,
        }
    }
}

/// Says what a function returns.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub enum FunctionResult {
    /// Marks a function with no known result.
    #[default]
    Unknown,
    /// Returns elements of its first argument.
    SameList,
    /// Returns one element of its first argument.
    Item,
    /// Returns an object of the class that it gets.
    ContainerObject,
    /// Returns the named folder of the project or a path inside it.
    ProjectFolder(String),
    /// Returns the folder of the file that it gets, with the text at the folder's end.
    FileFolder(String),
    /// Returns the folder of the theme that holds the file, or a path inside it.
    ThemeFolder,
    /// Returns the path that it gets, with the text at the path's end in place of a slash.
    SamePath(String),
}

/// Says what a function does.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct FunctionRoles {
    /// Says what the function returns.
    pub result: FunctionResult,
    /// Marks the argument whose elements the function gives to its closure one by one, or none.
    pub element_list_index: Option<u32>,
    /// Says whether the function registers a route.
    pub is_route_function: bool,
    /// Says whether the function runs a database query.
    pub is_query_function: bool,
}

/// Says what an attribute declares.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AttributeRole {
    /// Marks an entity.
    Entity,
    /// Marks a property that leads to one row.
    OneRelation,
    /// Marks a property that leads to many rows.
    ManyRelation,
    /// Marks a method that adds conditions to a query of its model.
    Scope,
    /// Marks a route.
    Route,
    /// Marks a method that returns the data of a template.
    Template,
    /// Marks a class or a method that runs on a queue or on a schedule.
    Worker,
    /// Marks a class whose code runs outside a request.
    Background,
}

//! Reads every type, attribute, member and call that the C# Security rules list for the data of a visitor.

use crate::listed_methods::{
    QUERY_MARK, assert_lines, assert_lines_with, load_security_rule, to_method, to_query, to_type_text,
};
use crate::marked_checks::assert_marked;

/// Marks a query with a value that comes straight from a visitor.
const REQUEST_MARK: &str = " // rawQuery(request)";

#[test]
fn marks_every_value_that_comes_straight_from_a_visitor() {
    let request_data = load_security_rule().request_data;
    let mut method_lines = Vec::new();

    // read a member of each type that holds a request
    for type_name in &request_data.types {
        method_lines.push(to_method(type_name, &to_query("receiver.Name"), REQUEST_MARK));
    }

    // read each member that holds what a visitor sends
    for type_operations in &request_data.input_members {
        for member_name in &type_operations.operations {
            let query_text = to_query(&format!("receiver.{member_name}"));
            method_lines.push(to_method(&type_operations.type_name, &query_text, REQUEST_MARK));
        }
    }

    // give a function to each call that adds a route
    for operation_name in &request_data.route_operations {
        let query_text = to_query("name");
        let route_text = format!("receiver.{operation_name}(\"/names\", (string name) => {query_text})");
        method_lines.push(to_method(
            "Microsoft.AspNetCore.Builder.WebApplication",
            &route_text,
            REQUEST_MARK,
        ));
    }
    assert_lines(&method_lines);
}

#[test]
fn marks_the_arguments_of_every_function_that_a_request_calls() {
    let request_data = load_security_rule().request_data;
    let query_text = to_query("name");

    // put each attribute for the method of a request on a method
    for attribute_name in &request_data.handler_attributes {
        let (namespace_name, class_name) = attribute_name.rsplit_once('.').unwrap();
        let written_name = class_name.strip_suffix("Attribute").unwrap();
        let method_line = format!("[{written_name}] public void Run(string name) {{ {query_text}; }}{REQUEST_MARK}");
        assert_lines_with(&format!("using {namespace_name};\n"), &[method_line]);
    }

    // a method of a request's class that other code cannot call gets no argument from a request
    for type_name in &request_data.handler_types {
        let class_text = format!("class Orders : {}\n{{", to_type_text(type_name));
        let public_line = format!("public void Run(string name) {{ {query_text}; }}{REQUEST_MARK}");
        let private_line = format!("void Find(string name) {{ {query_text}; }}{QUERY_MARK}");
        let source_text = format!("{class_text}\n{public_line}\n{private_line}\n}}\n");
        assert_marked("security", "src/Orders.cs", &[("src/Orders.cs", &source_text)]);
    }

    // a page takes a request only in a method whose name starts with one of these words
    for type_name in &request_data.page_types {
        let mut source_text = format!("class OrdersModel : {type_name}\n{{\n");

        // write each method that can take a request
        for name_start in &request_data.page_handler_starts {
            source_text.push_str(&format!(
                "public void {name_start}Async(string name) {{ {query_text}; }}{REQUEST_MARK}\n"
            ));
        }

        // write a method that no request calls
        source_text.push_str(&format!(
            "public void Find(string name) {{ {query_text}; }}{QUERY_MARK}\n}}\n"
        ));

        // read the class as the code of a page
        assert_marked(
            "security",
            "src/Orders.cshtml.cs",
            &[("src/Orders.cshtml.cs", &source_text)],
        );
    }
}

#[test]
fn marks_every_property_that_a_request_fills() {
    let query_text = to_query("Name");

    // put each attribute that takes a value from a request on a property
    for attribute_name in &load_security_rule().request_data.bound_attributes {
        let (namespace_name, class_name) = attribute_name.rsplit_once('.').unwrap();
        let written_name = class_name.strip_suffix("Attribute").unwrap();

        // read the property in a query
        let property_text = format!("[{written_name}] public string Name {{ get; set; }}");
        let method_line = format!("{property_text} void Run() {{ {query_text}; }}{REQUEST_MARK}");
        assert_lines_with(&format!("using {namespace_name};\n"), &[method_line]);
    }
}

#[test]
fn takes_no_service_for_the_data_of_a_visitor() {
    for type_name in &load_security_rule().request_data.service_types {
        let method_line = format!(
            "[HttpGet] public void Run({type_name} given) {{ {}; }}{QUERY_MARK}",
            to_query("given.Name")
        );
        assert_lines_with("using Microsoft.AspNetCore.Mvc;\n", &[method_line]);
    }
}

#[test]
fn reads_what_a_class_inherits_from_a_type_that_no_rule_lists() {
    let request_data = load_security_rule().request_data;
    for member_name in &request_data.inherited_members {
        // a member that holds a request says so by its name
        let is_request = request_data.request_members.contains(member_name);
        let line_mark = if is_request {
            REQUEST_MARK
        } else {
            QUERY_MARK
        };
        let source_text = format!(
            "class Orders : Acme.Web.OrdersPage\n{{\nvoid Run() {{ {}; }}{line_mark}\n}}\n",
            to_query(&format!("{member_name}.Items.Name"))
        );
        assert_marked("security", "src/Orders.cs", &[("src/Orders.cs", &source_text)]);
    }

    // any other name with a capital letter is the name of a type
    let class_text = format!(
        "class Orders : Acme.Web.OrdersPage\n{{\nvoid Run() {{ {}; }}\n}}\n",
        to_query("Texts.Items.Name")
    );
    assert_marked("security", "src/Orders.cs", &[("src/Orders.cs", &class_text)]);
}

#[test]
fn marks_a_member_or_a_call_of_an_unknown_type_that_holds_a_request() {
    let request_data = load_security_rule().request_data;
    let to_line = |value_text: &str| to_method("Acme.Web.Filter", &to_query(value_text), REQUEST_MARK);
    let mut method_lines = Vec::new();
    for member_name in &request_data.request_members {
        method_lines.push(to_line(&format!("receiver.{member_name}.Name")));
    }

    // a call returns what the visitor sent or writes it into the object that it gets
    for call_name in &request_data.request_calls {
        method_lines.push(to_line(&format!("receiver.{call_name}(\"name\").Name")));
        let statement_text = format!(
            "var item = new List<string>(); receiver.{call_name}(item); {}",
            to_query("item[0]")
        );
        method_lines.push(to_method("Acme.Web.Filter", &statement_text, REQUEST_MARK));
    }
    assert_lines(&method_lines);
}

#[test]
fn reads_every_static_member_that_says_something_about_a_visitor() {
    let mut method_lines = Vec::new();
    for type_operations in &load_security_rule().request_data.visitor_members {
        for member_name in &type_operations.operations {
            // a request says so by its type
            let value_text = format!("{}.{member_name}.Name", type_operations.type_name);
            method_lines.push(to_method("string", &to_query(&value_text), QUERY_MARK));
        }
    }
    method_lines.push(to_method("string", &to_query("Acme.Web.Texts.Current.Name"), ""));
    assert_lines(&method_lines);
}

#[test]
fn marks_the_arguments_of_a_method_that_gets_the_context_of_a_request() {
    let query_text = to_query("name");
    for type_name in &load_security_rule().request_data.handler_parameter_types {
        // no request calls a private method
        let public_line =
            format!("public void Run(string name, {type_name} context) {{ {query_text}; }}{REQUEST_MARK}");
        let private_line = format!("void Run(string name, {type_name} context) {{ {query_text}; }}{QUERY_MARK}");
        assert_lines(&[public_line, private_line]);
    }
}

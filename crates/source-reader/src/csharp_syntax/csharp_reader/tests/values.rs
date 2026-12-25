//! Tests what the walk of a C# file says about the values that the code calls, passes on and changes.

use super::list_operations;
use crate::csharp_syntax::described_facts::describe_source;

#[test]
fn follows_a_name_to_its_value() {
    assert_eq!(
        list_operations(
            "var order = given;\norder.Save(name);\nOrder? found = Find();\nfound!.Save();\nvar made = new Order(1);\nmade.Save();"
        ),
        [
            "3 (Order).Save((string))",
            "4 Find()",
            "5 (Order = this.Find()).Save()",
            "6 new Order(constant)",
            "7 (Order = new Order).Save()",
        ]
    );

    // a name keeps the type that its declaration wrote
    assert_eq!(
        list_operations("given = Find();\ngiven.Save();\nvar other = Load();\nother = Find();\nother.Save();"),
        [
            "2 Find()",
            "3 (Order = this.Find()).Save()",
            "4 Load()",
            "5 Find()",
            "6 this.Find().Save()",
        ]
    );
}

#[test]
fn reads_the_names_that_expressions_declare() {
    assert_eq!(
        list_operations(
            "if (Find(out Order found)) found.Save();\nif (given is Line { Id: 1 } line) line.Save();\nif (given is not Row row) return;\nrow.Save();\ntry { } catch (SqlException error) when (error.Number == 1) { error.Log(); }\nusing (var file = Open()) { file.Read(); }\nusing var next = Open();\nnext.Read();"
        ),
        [
            "2 Find(?)",
            "2 (Order).Save()",
            "3 (Line).Save()",
            "5 (Row).Save()",
            "6 (SqlException).Log()",
            "7 Open()",
            "7 this.Open().Read()",
            "8 Open()",
            "9 this.Open().Read()",
        ]
    );
}

#[test]
fn gives_the_name_of_a_pattern_the_value_that_it_tests() {
    assert_eq!(
        list_operations(
            "if (given is { } found) found.Save();\nif (given is not { } other) return;\nother.Save();\nif (Find() is not ({ } made)) return;\nmade.Save();\nif (given is { Parent: { } parent }) parent.Save();"
        ),
        [
            "2 (Order).Save()",
            "4 (Order).Save()",
            "5 Find()",
            "6 this.Find().Save()",
            "7 ?.Save()",
        ]
    );
}

#[test]
fn reads_the_member_after_a_question_mark() {
    assert_eq!(
        list_operations("given?.Lines?[0].Save(1);\nFind()?.Parent?.Load();"),
        [
            "2 (Order).Lines[].Save(constant)",
            "3 Find()",
            "3 this.Find().Parent.Load()",
        ]
    );
}

#[test]
fn chooses_the_value_that_can_change() {
    assert_eq!(
        list_operations(
            "Save(given ?? Order.Empty);\nSave(isOpen ? \"a\" : name);\nSave(isOpen ? \"a\" : \"b\");\nSave(size switch { 1 => \"a\", _ => name });\nSave((Line)given);\nSave(given as Line);"
        ),
        [
            "2 Save((Order))",
            "3 Save((string))",
            "4 Save(constant)",
            "5 Save((string))",
            "6 Save((Line = (Order)))",
            "7 Save((Line = (Order)))",
        ]
    );
}

#[test]
fn joins_texts_and_keeps_fixed_ones_apart() {
    assert_eq!(
        list_operations(
            "Save(\"a\" + \"b\" + 1);\nSave($\"a {nameof(Order)} {3:N0}\");\nSave(\"a\" + Table);\nSave($\"a {Shop.Table}\");\nSave(\"a\" + name);\nSave($\"a {name}\");\nvar text = \"a\";\ntext += \"b\";\nSave(text);\ntext += name;\nSave(text);\nSave(Table.Trim() + \"a\");\nSave($\"a\");"
        ),
        [
            "2 Save(constant + constant + constant)",
            "3 Save(constant + constant + constant)",
            "4 Save(constant + this.Table)",
            "5 Save(constant + this.Shop.Table)",
            "6 Save(?)",
            "7 Save(?)",
            "10 Save(constant + constant)",
            "12 Save(?)",
            "13 this.Table.Trim()",
            "13 Save(?)",
            "14 Save(constant)",
        ]
    );
}

/// Returns the last operation of a method's body without its line.
fn read_last_operation(body_text: &str) -> String {
    let last_operation = list_operations(body_text).pop().unwrap_or_default();
    last_operation
        .split_once(' ')
        .map_or(last_operation.clone(), |(_, operation_text)| operation_text.to_owned())
}

#[test]
fn keeps_the_value_from_before_a_branch_that_sets_a_fixed_one() {
    for branch_text in [
        "if (name == null) name = \"a\";",
        "if (name == null) { name = \"a\"; }",
        "if (name == null) { Save(); } else name = \"a\";",
        "if (isOpen) { if (name == null) name = \"a\"; }",
        "try { Load(); } catch { name = \"a\"; }",
        "switch (size) { case 1: name = \"a\"; break; }",
        "foreach (var order in orders) name = \"a\";",
        "for (var id = 0; id < size; id++) { name = \"a\"; }",
        "while (isOpen) name = \"a\";",
        "orders.ForEach(order => name = \"a\");",
        "void Reset() { name = \"a\"; }",
        "name ??= \"a\";",
        "if (isOpen) { name = \"a\"; name = \"b\"; }",
    ] {
        let last_operation = read_last_operation(&format!("{branch_text}\nSave(name);"));
        assert_eq!(last_operation, "Save((string))", "{branch_text}");
    }

    // the name holds the fixed text after code that always runs
    for known_text in [
        "name = \"a\";",
        "{ name = \"a\"; }",
        "try { name = \"a\"; } finally { Load(); }",
        "using (Open()) { name = \"a\"; }",
        "if ((name = \"a\") != null) Load();",
        "if (name == null) name = \"a\";\nname = \"b\";",
    ] {
        let last_operation = read_last_operation(&format!("{known_text}\nSave(name);"));
        assert_eq!(last_operation, "Save(constant)", "{known_text}");
    }

    // a branch sees its own text, and the other branch does not
    assert_eq!(
        read_last_operation("if (name == null) { name = \"a\"; Save(name); }"),
        "Save(constant)"
    );
    assert_eq!(
        read_last_operation("if (name == null) name = \"a\"; else Save(name);"),
        "Save((string))"
    );
}

#[test]
fn keeps_what_a_branch_changes() {
    // a value that can change stays after the branch, and a name with no value yet takes the texts of its branches
    for (body_text, expected_operation) in [
        ("var text = \"a\";\nif (isOpen) text = name;", "Save((string))"),
        ("string text = \"a\";\nif (isOpen) text = name;", "Save((string))"),
        (
            "string text;\nif (isOpen) text = \"a\"; else text = \"b\";",
            "Save(constant)",
        ),
        (
            "string text;\nif (isOpen) text = name; else text = \"b\";",
            "Save((string = (string)))",
        ),
        (
            "var text = name;\nif (isOpen) { text = \"a\"; text = Load(); }",
            "Save(this.Load())",
        ),
    ] {
        let last_operation = read_last_operation(&format!("{body_text}\nSave(text);"));
        assert_eq!(last_operation, expected_operation, "{body_text}");
    }
}

#[test]
fn knows_no_fixed_number_of_a_counted_name() {
    for counting_text in [
        "count++;",
        "++count;",
        "count--;",
        "if (isOpen) count++;",
        "Load(count++);",
    ] {
        let last_operation = read_last_operation(&format!("var count = 0;\n{counting_text}\nSave(count);"));
        assert_eq!(last_operation, "Save((int))", "{counting_text}");
    }

    // a sign before a number changes nothing
    assert_eq!(read_last_operation("var count = 3;\nSave(-count);"), "Save(constant)");
}

#[test]
fn tells_a_query_with_no_limit_from_other_texts() {
    assert_eq!(
        list_operations(
            "Save(\"select id from orders\");\nSave(@\"select id from orders limit 5\");\nSave(\"\"\"\n  with open as (select id from orders)\n  select id from open\n  \"\"\");\nSave(\"select top (20) id from orders\");\nSave(\"SELECT an order\");"
        ),
        [
            "2 Save(every row)",
            "3 Save(query)",
            "4 Save(every row)",
            "8 Save(query)",
            "9 Save(query)",
        ]
    );
}

#[test]
fn types_what_new_creates_by_the_code_around_it() {
    let source_text = r"class Shop
{
    HttpClient client = new();
    Order Main { get; } = new(1);
    Order Other => new(2);
    Order this[int key] { get { return new(3); } }
    Order Make(bool isFirst)
    {
        if (isFirst) { return new(4); }
        client = new();
        this.client = new();
        Order made = isFirst ? new(5) : Find() ?? new(6);
        made = isFirst switch { true => new(7), _ => null };
        return made;
    }
    async Task<Order> MakeAsync() => new(8);
    Func<Order> Maker() => () => new(9);
    void Pass() { Save(new(10)); }
}
";
    let created_lines: Vec<String> = describe_source(source_text)
        .list_operations()
        .into_iter()
        .filter(|operation_line| operation_line.contains(" new ") && !operation_line.contains(" = "))
        .map(|operation_line| operation_line.split(" @").next().unwrap_or_default().to_owned())
        .collect();
    assert_eq!(
        created_lines,
        [
            "3 new HttpClient()",
            "4 new Order(constant)",
            "5 new Order(constant)",
            "6 new Order(constant)",
            "9 new Order(constant)",
            "10 new HttpClient()",
            "11 new HttpClient()",
            "12 new Order(constant)",
            "12 new Order(constant)",
            "13 new Order(constant)",
            "16 new Order(constant)",
            "17 new (constant)",
            "18 new (constant)",
        ]
    );
}

#[test]
fn gives_a_name_the_result_of_its_waited_task() {
    assert_eq!(
        list_operations("var task = Find();\ntask.Start();\nawait task;\ntask.Result.Save();\n(await Find()).Save();"),
        [
            "2 await Find()",
            "3 this.Find().Start()",
            "5 await this.Find().Result",
            "5 await this.Find().Result.Save()",
            "6 await Find()",
            "6 await this.Find().Save()",
        ]
    );

    // the call for every task waits for each of them
    assert_eq!(
        list_operations(
            "var first = Find();\nvar second = Load();\nawait Task.WhenAll(first, second);\nSave(first.Result, second.Result);"
        ),
        [
            "2 Find()",
            "3 Load()",
            "4 await this.Task.WhenAll(this.Find(), this.Load())",
            "5 await this.Find().Result",
            "5 await this.Load().Result",
            "5 Save(await this.Find().Result, await this.Load().Result)",
        ]
    );
}

#[test]
fn waits_for_each_task_of_a_call_for_several() {
    // an operation keeps four arguments. the walk knows the others too, and those that a list holds
    for waiting_text in [
        "await Task.WhenAll(task, two, three, four, five, six);",
        "await Task.WhenAll(two, three, four, five, six, task).ConfigureAwait(false);",
        "await Task.WhenAll([task, two]);",
        "await Task.WhenAll(new[] { two, task });",
        "Task[] tasks = [two, task];\nawait Task.WhenAll(tasks);",
        "var tasks = new List<Task> { two, task };\nawait Task.WhenAll(tasks).WaitAsync(limit);",
        "var both = Task.WhenAll(task, two);\nawait both;",
        "await Task.WhenAny(task, Task.Delay(5));",
    ] {
        let used_lines = list_operations(&format!("var task = Find();\n{waiting_text}\nSave(task.Result);"));
        let last_line = used_lines.last().map(String::as_str).unwrap_or_default();
        assert!(
            last_line.ends_with("Save(await this.Find().Result)"),
            "{waiting_text}: {last_line}"
        );
    }

    // a call that nothing waits for leaves its tasks as they are
    for waiting_text in [
        "Task.WhenAll(task);",
        "await Task.WhenAll(two);",
        "await Task.Run(task);",
    ] {
        let used_lines = list_operations(&format!("var task = Find();\n{waiting_text}\nSave(task.Result);"));
        let last_line = used_lines.last().map(String::as_str).unwrap_or_default();
        assert!(
            last_line.ends_with("Save(this.Find().Result)"),
            "{waiting_text}: {last_line}"
        );
    }
}

#[test]
fn writes_down_a_client_that_a_member_keeps() {
    assert_eq!(
        list_operations(
            "var local = new HttpClient();\n_client = new HttpClient();\nthis._client ??= new HttpClient(handler);\n_order = new Order();"
        ),
        [
            "2 new HttpClient()",
            "3 new HttpClient()",
            "3 this._client = (HttpClient = new HttpClient)",
            "4 new HttpClient(this.handler)",
            "4 this._client = (HttpClient = new HttpClient)",
            "5 new Order()",
        ]
    );
}

#[test]
fn writes_down_the_members_that_a_check_reads() {
    assert_eq!(
        list_operations(
            "var start = new ProcessStartInfo { FileName = \"sh\", Arguments = name, UseShellExecute = false };\nstart.Arguments = \"-c\";\ncommand.CommandText = name;\ncommand.CommandText += name;\ncommand.Timeout = 5;\nshown = (MarkupString)name;\nSave(task.Status);"
        ),
        [
            "2 new ProcessStartInfo()",
            "2 (ProcessStartInfo = new ProcessStartInfo).FileName = constant",
            "2 (ProcessStartInfo = new ProcessStartInfo).Arguments = (string)",
            "3 (ProcessStartInfo = new ProcessStartInfo).Arguments = constant",
            "4 this.command.CommandText = (string)",
            "5 this.command.CommandText = ?",
            "7 new MarkupString((string))",
            "8 this.task.Status",
            "8 Save(this.task.Status)",
        ]
    );
}

#[test]
fn writes_down_the_members_between_inner_braces() {
    assert_eq!(
        list_operations(
            "var tool = new Process { StartInfo = { FileName = name, Arguments = \"-c\" }, Exited = true };\nvar job = new Job { First = { Start = { FileName = name } }, Last = { FileName = name } };\nvar list = new Jobs { First = { FileName = \"sh\" }, Last = new Job { FileName = name } };"
        ),
        [
            "2 new Process()",
            "2 (Process = new Process).StartInfo.FileName = (string)",
            "2 (Process = new Process).StartInfo.Arguments = constant",
            "3 new Job()",
            "3 (Job = new Job).Last.FileName = (string)",
            "4 new Job()",
            "4 (Job = new Job).FileName = (string)",
            "4 new Jobs()",
            "4 (Jobs = new Jobs).First.FileName = constant",
        ]
    );
}

#[test]
fn writes_down_the_reads_that_can_load_rows_in_a_loop() {
    assert_eq!(
        list_operations(
            "Save(given.Customer);\nforeach (var order in orders) { Save(order.Customer.Name, order.Lines.Count, order.size); }"
        ),
        [
            "2 Save((Order).Customer)",
            "3 this.orders[].Customer in loop over this.orders",
            "3 this.orders[].Customer.Name in loop over this.orders",
            "3 this.orders[].Lines in loop over this.orders",
            "3 Save(this.orders[].Customer.Name, this.orders[].Lines.Count, this.orders[].size) in loop over this.orders",
        ]
    );
}

#[test]
fn knows_the_size_of_a_list_that_the_code_writes() {
    assert_eq!(
        list_operations(
            "Save([given, given]);\nSave(new[] { given });\nSave(new List<Order> { given });\nSave([.. orders]);\nSave([.. orders, given]);\nSave([]);\nSave(new List<Order>());\nint[] sizes = { 1, 2 };\nSave(sizes);"
        ),
        [
            "2 Save(fixed size list)",
            "3 Save(fixed size list)",
            "4 new List`1()",
            "4 Save((List`1<Order> = fixed size list))",
            "5 Save(this.orders)",
            "6 Save(?)",
            "7 Save(?)",
            "8 new List`1()",
            "8 Save((List`1<Order> = new List`1))",
            "10 Save(([]<int> = fixed size list))",
        ]
    );
}

#[test]
fn calls_no_method_through_a_local_name() {
    assert_eq!(
        list_operations(
            "Func<int, int> save = size => size;\nsave(1);\nSave<Order>(1);\nthis.Save(2);\nbase.Save(3);\nSave(1)(2);"
        ),
        [
            "4 Save<Order>(constant)",
            "5 this.Save(constant)",
            "6 this.Save(constant)",
            "7 Save(constant)",
        ]
    );
}

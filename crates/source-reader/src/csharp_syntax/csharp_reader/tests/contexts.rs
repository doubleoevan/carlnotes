//! Tests the loops, the lambdas and the queries that the walk of a C# file follows.

use super::list_operations;
use crate::csharp_syntax::described_facts::describe_source;

#[test]
fn reads_the_list_of_a_loop_once() {
    assert_eq!(
        list_operations("foreach (var order in Load()) { order.Save(); }\nSave();"),
        [
            "2 Load()",
            "2 this.Load()[].Save() in loop over this.Load()",
            "3 Save()",
        ]
    );
    assert_eq!(
        list_operations(
            "await foreach (Order order in Load()) order.Save();\nforeach (var (id, size) in Pairs()) id.Save();"
        ),
        [
            "2 Load()",
            "2 (Order = this.Load()[]).Save() in loop over this.Load()",
            "3 Pairs()",
            "3 ?.Save() in loop over this.Pairs()",
        ]
    );
}

#[test]
fn repeats_each_part_of_a_loop_but_its_start() {
    assert_eq!(
        list_operations("for (var id = First(); id < Last(); id = Next()) { Save(); }"),
        [
            "2 First()",
            "2 Last() in loop over this.Last()",
            "2 Next() in loop over this.Last()",
            "2 Save() in loop over this.Last()",
        ]
    );
    assert_eq!(
        list_operations("while (Read()) Save();\ndo { Load(); } while (Next());"),
        [
            "2 Read() in while loop over ?",
            "2 Save() in while loop over ?",
            "3 Load() in while loop over ?",
            "3 Next() in while loop over ?",
        ]
    );

    // a loop to a fixed number ends after as many rounds as the code writes
    assert_eq!(
        list_operations(
            "for (var id = 0; id < 3; id++) Save(id);\nfor (var id = given; id < 3 && isOpen; id++) Save();"
        ),
        [
            "2 Save((int)) in fixed loop over constant",
            "3 Save() in fixed loop over constant",
        ]
    );

    // a loop that counts down starts at its limit
    assert_eq!(
        list_operations("for (var id = rows.Count - 1; id >= 0; id--) Save();\nfor (var id = 3; id > 0; id--) Save();"),
        [
            "2 Save() in loop over this.rows.Count",
            "3 Save() in fixed loop over constant",
        ]
    );
}

#[test]
fn marks_a_loop_that_walks_no_rows() {
    // a loop that looks for a free name
    assert_eq!(
        list_operations(
            "while (await names.AnyAsync(row => row.Is(name))) name = Next();\ndo { Next(); } while (!(Count() > 0));"
        ),
        [
            "2 this.names[].Is((string)) in lambda of this.names.AnyAsync in while rowless loop over ?",
            "2 await this.names.AnyAsync(?) in while rowless loop over ?",
            "2 Next() in while rowless loop over ?",
            "3 Next() in while rowless loop over ?",
            "3 Count() in while rowless loop over ?",
        ]
    );

    // a loop that goes on until the program stops
    assert_eq!(
        list_operations(
            "while (!token.IsCancellationRequested) Save();\nwhile (true) Save();\ndo Save(); while (await timer.WaitForNextTickAsync());"
        ),
        [
            "2 this.token.IsCancellationRequested in while rowless loop over ?",
            "2 Save() in while rowless loop over ?",
            "3 Save() in while rowless loop over ?",
            "4 Save() in while rowless loop over ?",
            "4 await this.timer.WaitForNextTickAsync() in while rowless loop over ?",
        ]
    );

    // a loop that waits, that tries again or that takes many rows in each round
    assert_eq!(
        list_operations(
            "while (watch.Elapsed < limit) Save();\nfor (; DateTime.UtcNow < limit;) Save();\nfor (;;) Save();"
        ),
        [
            "2 this.watch.Elapsed in while rowless loop over ?",
            "2 Save() in while rowless loop over ?",
            "3 this.DateTime.UtcNow in rowless loop over this.limit",
            "3 Save() in rowless loop over this.limit",
            "4 Save() in rowless loop over ?",
        ]
    );
    assert_eq!(
        list_operations(
            "for (var attempt = 0; attempt < limit; attempt++) Save();\ndo Save(); while (++_retryCount < limit);\nfor (var row = 0; row < rows.Count; row += BatchSize) Save();"
        ),
        [
            "2 Save() in rowless loop over this.limit",
            "3 Save() in while rowless loop over ?",
            "4 Save() in rowless loop over this.rows.Count",
        ]
    );

    // a step of one row and a step to the next row walk each row
    assert_eq!(
        list_operations(
            "for (var row = 0; row < rows.Count - 1; row += 1) Save();\nfor (var node = first; node != null; node = node.Next) Save();"
        ),
        [
            "2 Save() in loop over this.rows.Count",
            "3 this.first.Next in loop over this.first",
            "3 Save() in loop over this.first",
        ]
    );

    // a question inside the loop or inside a lambda of the condition says nothing about the loop
    assert_eq!(
        list_operations("while (Read()) names.Any();\nwhile (Read(() => names.Any())) { }"),
        [
            "2 Read() in while loop over ?",
            "2 this.names.Any() in while loop over ?",
            "3 this.names.Any() in lambda of ?.Read in while loop over ?",
            "3 Read(?) in while loop over ?",
        ]
    );
}

#[test]
fn gives_a_lambda_one_row_of_the_list_that_its_call_is_on() {
    assert_eq!(
        list_operations(
            "orders.ForEach(order => order.Save());\norders.ForEach(order => names.Last = order.Customer);"
        ),
        [
            "2 this.orders[].Save() in lambda of this.orders.ForEach",
            "2 this.orders.ForEach(?)",
            "3 this.orders[].Customer in callless lambda of this.orders.ForEach",
            "3 this.orders.ForEach(?)",
        ]
    );
    assert_eq!(
        list_operations("Parallel.ForEach(orders, async (order, state) => { order.Save(); state.Stop(); });"),
        [
            "2 this.orders[].Save() in async lambda of this.orders.ForEach",
            "2 ?.Stop() in async lambda of this.orders.ForEach",
            "2 this.Parallel.ForEach(this.orders, ?)",
        ]
    );

    // a written type says more than the list
    assert_eq!(
        list_operations("app.MapGet(\"/\", (Store store) => store.Load());"),
        [
            "2 (Store).Load() in lambda of this.app.MapGet",
            "2 this.app.MapGet(constant, ?)",
        ]
    );

    // a lambda that no call takes has no list. the code calls one that it gives a variable
    assert_eq!(
        list_operations("Func<int, int> twice = size => size.Double();\nnames.Last = size => size.Double();"),
        ["2 ?.Double() in lambda of ?.Invoke", "3 ?.Double() in lambda of ?.",]
    );
}

#[test]
fn starts_a_function_outside_the_loop_around_it() {
    assert_eq!(
        list_operations("while (true) { Save(); void Save() { Write(); } }"),
        ["2 Save() in while rowless loop over ?", "2 Write() @Save"]
    );
}

#[test]
fn reads_a_query_as_a_call_on_its_first_list() {
    assert_eq!(
        list_operations(
            "var rows = from order in context.Orders\n  join Line line in context.Lines on order.Id equals line.OrderId into lines\n  let size = order.Lines\n  where order.IsOpen\n  group order by order.Region into region\n  select region.Total();\nrows.ToList();"
        ),
        [
            "3 this.context.Lines in lambda of this.context.Orders.Select",
            "3 this.context.Orders[].Id in lambda of this.context.Orders.Select",
            "3 (Line = this.context.Lines[]).OrderId in lambda of this.context.Orders.Select",
            "4 this.context.Orders[].Lines in lambda of this.context.Orders.Select",
            "5 this.context.Orders[].IsOpen in lambda of this.context.Orders.Select",
            "6 this.context.Orders[].Region in lambda of this.context.Orders.Select",
            "7 ?.Total() in lambda of this.context.Orders.Select",
            "8 this.context.Orders.Select().ToList()",
        ]
    );
}

#[test]
fn keeps_the_names_of_a_block_inside_the_block() {
    assert_eq!(
        list_operations(
            "{ var order = Find(); order.Save(); }\norder.Load();\nforeach (var line in orders) { }\nline.Load();"
        ),
        [
            "2 Find()",
            "2 this.Find().Save()",
            "3 this.order.Load()",
            "5 this.line.Load()",
        ]
    );
}

#[test]
fn survives_deep_nesting() {
    let nesting_depth = 20_000;
    for (opening_text, closing_text) in [
        ("class A { int B = ", "; }"),
        ("class A { int B = (", "); }"),
        ("class A { void B() {", "} }"),
        ("class A {", "}"),
        ("namespace A {", "}"),
        ("class A { int B = a?.b(", "); }"),
        ("class A { int B = b => {", "}; }"),
        ("class A { int B = a + ", "; }"),
        ("class A { int B = a ? b : ", "; }"),
        ("class A { int B = new() { C = [", "] }; }"),
        ("class A { List<", "> B; }"),
        ("class A { void B() { foreach (var a in b) ", "; } }"),
    ] {
        // repeat the middle of the text, such as one bracket, one block or one operator
        let repeated_open = opening_text.rsplit(' ').next().unwrap_or_default();
        let source_text = format!(
            "{opening_text}{}1{}{closing_text}",
            repeated_open.repeat(nesting_depth),
            closing_text.chars().take(1).collect::<String>().repeat(nesting_depth)
        );

        // only read the source, because the text of a fact goes as deep as the code
        describe_source(&source_text);
    }
}

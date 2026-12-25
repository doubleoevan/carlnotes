//! Checks that a C# name resolves in the compiler's order: a nested type, each namespace around the code, then the
//! aliases and the usings.

use crate::support::{list_calls, list_references, list_unresolved, read_files};

/// Holds a class of a billing namespace with one method.
const INVOICE_FILE: (&str, &str) = (
    "src/Billing/Invoice.cs",
    "namespace Acme.Billing;\n\npublic class Invoice\n{\n    public void Send() { }\n}\n",
);

/// Holds another class of the same namespace.
const RECEIPT_FILE: (&str, &str) = (
    "src/Billing/Receipt.cs",
    "namespace Acme.Billing;\n\npublic class Receipt { }\n",
);

/// Names the file that uses the other files' types.
const SERVICE_PATH: &str = "src/Visits/VisitService.cs";

/// Reads the service with the files of the billing namespace and lists what the service references.
fn list_service_references(service_text: &str, other_files: &[(&str, &str)]) -> Vec<String> {
    // read the service with the files of the namespace
    let mut source_files = vec![INVOICE_FILE, RECEIPT_FILE, (SERVICE_PATH, service_text)];
    source_files.extend_from_slice(other_files);
    let read_result = read_files("quality", &source_files);

    // list the paths that the service references
    list_references(&read_result, SERVICE_PATH)
        .into_iter()
        .map(str::to_owned)
        .collect()
}

#[test]
fn references_only_the_file_that_declares_a_used_type() {
    let service_text = "using Acme.Billing;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                        private readonly Invoice _invoice = new();\n}\n";
    assert_eq!(list_service_references(service_text, &[]), [INVOICE_FILE.0]);
}

#[test]
fn links_a_name_to_the_class_of_its_own_language() {
    // declare a Java class with the full name of the C# class, and use it in Java
    let java_class = (
        "java/Acme/Billing/Invoice.java",
        "package Acme.Billing;\n\npublic class Invoice {\n  public void Send() {}\n}\n",
    );
    let java_service = (
        "java/Acme/Visits/VisitService.java",
        "package Acme.Visits;\n\nimport Acme.Billing.Invoice;\n\npublic class VisitService {\n  private Invoice invoice;\n}\n",
    );

    // read them beside the C# files
    let service_text = "using Acme.Billing;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                        private readonly Invoice _invoice = new();\n}\n";
    let source_files = [INVOICE_FILE, (SERVICE_PATH, service_text), java_class, java_service];
    let read_result = read_files("quality", &source_files);

    // expect one reference in each language
    assert_eq!(list_references(&read_result, SERVICE_PATH), [INVOICE_FILE.0]);
    assert_eq!(list_references(&read_result, java_service.0), [java_class.0]);
}

#[test]
fn finds_a_type_of_a_namespace_around_the_code() {
    let service_text = "namespace Acme.Visits.Api;\n\npublic class VisitService(Visit visit) { }\n";
    let visit_file = (
        "src/Visits/Visit.cs",
        "namespace Acme.Visits;\n\npublic class Visit { }\n",
    );
    assert_eq!(list_service_references(service_text, &[visit_file]), [visit_file.0]);
}

#[test]
fn prefers_a_closer_declaration_to_a_using() {
    let service_text = "using Microsoft.EntityFrameworkCore;\nusing Acme.Billing;\n\nnamespace Acme.Visits;\n\n\
                        public class VisitService\n{\n    public DbContext Context;\n    public Invoice Invoice;\n}\n";
    let own_files = [
        (
            "src/Visits/DbContext.cs",
            "namespace Acme.Visits;\n\npublic class DbContext { }\n",
        ),
        (
            "src/Visits/Invoice.cs",
            "namespace Acme.Visits;\n\npublic class Invoice { }\n",
        ),
    ];
    assert_eq!(
        list_service_references(service_text, &own_files),
        [own_files[0].0, own_files[1].0]
    );
}

#[test]
fn leaves_a_name_that_two_usings_supply() {
    let service_text = "using Acme.Billing;\nusing Acme.Archive;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n\
                        {\n    public void Run(Invoice invoice) { invoice.Send(); }\n}\n";
    let archive_file = (
        "src/Archive/Invoice.cs",
        "namespace Acme.Archive;\n\npublic class Invoice\n{\n    public void Send() { }\n}\n",
    );
    let read_result = read_files("quality", &[INVOICE_FILE, archive_file, (SERVICE_PATH, service_text)]);
    assert_eq!(
        list_references(&read_result, SERVICE_PATH),
        [archive_file.0, INVOICE_FILE.0]
    );
    assert!(list_calls(&read_result, SERVICE_PATH).is_empty());
}

#[test]
fn tells_types_apart_by_their_type_parameters() {
    let service_text = "namespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                        public Result<string> Find() => Result<string>.Ok(\"\");\n    \
                        public Result<string> Fail() => new();\n}\n";
    let plain_file = (
        "src/Visits/Result.cs",
        "namespace Acme.Visits;\n\npublic class Result\n{\n    public static Result Ok() => new();\n}\n",
    );
    let generic_file = (
        "src/Visits/ResultOfT.cs",
        "namespace Acme.Visits;\n\npublic class Result<T>\n{\n    public static Result<T> Ok(T value) => new();\n}\n",
    );
    let read_result = read_files("quality", &[plain_file, generic_file, (SERVICE_PATH, service_text)]);
    assert_eq!(list_references(&read_result, SERVICE_PATH), [generic_file.0]);

    // the map names a constructed type as the code writes it, with no count of its type parameters
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        ["Ok src/Visits/ResultOfT.cs:5", "Result src/Visits/ResultOfT.cs:6"]
    );
}

#[test]
fn finds_a_type_in_a_file_with_another_name() {
    let service_text = "namespace Acme.Visits;\n\npublic record VisitService(Slot Slot);\n";
    let models_file = (
        "src/Visits/Models.cs",
        "namespace Acme.Visits;\n\npublic record Visit(int Id);\npublic record Slot(int Hour);\n",
    );
    assert_eq!(list_service_references(service_text, &[models_file]), [models_file.0]);
}

#[test]
fn reads_a_full_name_and_the_global_alias() {
    // write a full name and a name with `global::`
    let service_text = "namespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                        public Acme.Billing.Invoice First;\n    public global::Acme.Billing.Receipt Second;\n}\n";
    assert_eq!(
        list_service_references(service_text, &[]),
        [INVOICE_FILE.0, RECEIPT_FILE.0]
    );

    // the namespace `Acme.Visits.Acme` hides the outer `Acme`. a name with `global::` still finds the outer one
    let hidden_file = (
        "src/Visits/Acme.cs",
        "namespace Acme.Visits.Acme.Billing;\n\npublic class Invoice { }\n",
    );
    assert_eq!(
        list_service_references(service_text, &[hidden_file]),
        [RECEIPT_FILE.0, hidden_file.0]
    );
}

#[test]
fn goes_on_from_a_namespace_around_the_code() {
    let service_text = "namespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                        public void Run() { Billing.Invoice invoice = new(); invoice.Send(); }\n}\n";
    let read_result = read_files("quality", &[INVOICE_FILE, (SERVICE_PATH, service_text)]);
    assert_eq!(list_references(&read_result, SERVICE_PATH), [INVOICE_FILE.0]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        ["Invoice src/Billing/Invoice.cs:5", "Send src/Billing/Invoice.cs:5"]
    );
}

#[test]
fn leaves_a_name_behind_an_extern_alias() {
    let service_text = "extern alias OldBilling;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                        public OldBilling::Acme.Billing.Invoice Invoice;\n}\n";
    assert!(list_service_references(service_text, &[]).is_empty());
}

#[test]
fn finds_the_types_that_a_type_and_its_base_type_nest() {
    let page_file = (
        "src/Pages/Page.cs",
        "namespace Acme.Pages;\n\npublic class Page\n{\n    public class Row\n    {\n        public void Draw() { }\n    \
         }\n}\n",
    );
    let service_text = "using Acme.Pages;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                        public void Run(Page.Row row) { row.Draw(); }\n}\n\npublic class VisitPage : Page\n{\n    \
                        private Row _row;\n    public void Show() { _row.Draw(); }\n}\n";
    let read_result = read_files("quality", &[page_file, (SERVICE_PATH, service_text)]);
    assert_eq!(list_references(&read_result, SERVICE_PATH), [page_file.0]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        ["Draw src/Pages/Page.cs:7", "Draw src/Pages/Page.cs:13"]
    );
}

#[test]
fn reads_a_using_inside_a_namespace_and_several_namespaces() {
    let service_text = "namespace Acme.Visits\n{\n    using Acme.Billing;\n\n    public class VisitService\n    {\n        \
                        public Invoice Invoice;\n    }\n}\n\nnamespace Acme.Reports\n{\n    public class ReportService\n    \
                        {\n        public Report Report;\n    }\n}\n";
    let report_file = (
        "src/Reports/Report.cs",
        "namespace Acme.Reports;\n\npublic class Report { }\n",
    );
    assert_eq!(
        list_service_references(service_text, &[report_file]),
        [INVOICE_FILE.0, report_file.0]
    );
}

#[test]
fn reads_a_using_that_goes_on_from_the_namespace_around_it() {
    let service_text = "namespace Acme.Visits\n{\n    using Billing;\n\n    public class VisitService\n    {\n        \
                        public Invoice Invoice;\n    }\n}\n";
    assert_eq!(list_service_references(service_text, &[]), [INVOICE_FILE.0]);

    // a using outside every namespace writes the full name
    let outer_text = "using Billing;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                      public Invoice Invoice;\n}\n";
    assert!(list_service_references(outer_text, &[]).is_empty());
}

#[test]
fn lists_the_types_of_a_tuple_and_of_a_delegate() {
    let service_texts = [
        "using Acme.Billing;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{\n    \
         public (Invoice Invoice, int Count) Load() => default;\n}\n",
        "using Acme.Billing;\n\nnamespace Acme.Visits;\n\npublic delegate Invoice VisitService(int id);\n",
        "using Acme.Billing;\n\nnamespace Acme.Visits;\n\npublic class VisitService\n{\n    \
         public object Load() => Cache<Invoice>.Shared;\n}\n",
    ];
    for service_text in service_texts {
        assert_eq!(
            list_service_references(service_text, &[]),
            [INVOICE_FILE.0],
            "{service_text}"
        );
    }
}

#[test]
fn reads_a_name_that_is_a_member_and_its_type() {
    let invoice_value = "using Acme.Billing;\n\nnamespace Acme.Visits;\n\npublic class VisitService : Base\n{\n    \
                         public object Load() => Invoice.Empty;\n}\n";
    let to_base_file = |member_type: &'static str| -> (&str, String) {
        (
            "src/Visits/Base.cs",
            format!("namespace Acme.Visits;\n\npublic class Base\n{{\n    public {member_type} Invoice;\n}}\n"),
        )
    };

    // the member hides the type unless it holds a value of the type
    let (base_path, typed_text) = to_base_file("Billing.Invoice");
    assert_eq!(
        list_service_references(invoice_value, &[(base_path, &typed_text)]),
        [INVOICE_FILE.0, base_path]
    );
    let (base_path, number_text) = to_base_file("int");
    assert_eq!(
        list_service_references(invoice_value, &[(base_path, &number_text)]),
        [base_path]
    );
}

#[test]
fn reads_an_attribute_by_its_short_name() {
    let attribute_file = (
        "src/Visits/AuditedAttribute.cs",
        "namespace Acme.Visits;\n\npublic class AuditedAttribute : System.Attribute { }\n",
    );
    let service_text = "namespace Acme.Visits;\n\n[Audited]\npublic class VisitService { }\n";
    assert_eq!(
        list_service_references(service_text, &[attribute_file]),
        [attribute_file.0]
    );
}

#[test]
fn reads_an_attribute_with_type_arguments() {
    // each number of type parameters makes another class
    for (class_name, written_name) in [
        ("AuditedAttribute<TKey>", "Audited<System.Guid>"),
        ("AuditedAttribute<TKey, TValue>", "AuditedAttribute<int, List<string>>"),
        ("Audited<TKey>", "Audited<int>"),
    ] {
        let class_text = format!("namespace Acme.Visits;\n\npublic class {class_name} : System.Attribute {{ }}\n");
        let to_service_text = |written_name: &str| {
            format!("namespace Acme.Visits;\n\n[{written_name}(3)]\npublic class VisitService {{ }}\n")
        };
        let list_references = |written_name: &str| {
            list_service_references(
                &to_service_text(written_name),
                &[("src/Visits/Audited.cs", &class_text)],
            )
        };
        assert_eq!(list_references(written_name), ["src/Visits/Audited.cs"], "{class_name}");
        assert!(list_references("Audited").is_empty(), "{class_name}");
    }
}

#[test]
fn reads_an_attribute_class_with_no_usual_ending() {
    let service_text = "namespace Acme.Visits;\n\n[Audited]\npublic class VisitService { }\n";
    let to_class_text = |base_text: &str| format!("namespace Acme.Visits;\n\npublic class Audited{base_text} {{ }}\n");
    let class_path = "src/Visits/Audited.cs";
    assert_eq!(
        list_service_references(service_text, &[(class_path, &to_class_text(" : System.Attribute"))]),
        [class_path]
    );

    // the brackets never name a class that is no attribute
    assert!(list_service_references(service_text, &[(class_path, &to_class_text(""))]).is_empty());
}

#[test]
fn reports_a_static_using_of_a_type_that_no_file_declares() {
    let service_text = "using static Acme.Billing.Prices;\nusing static System.Math;\n\nnamespace Acme.Visits;\n\n\
                        public class VisitService { }\n";

    // a file that adds a type to a namespace of .NET does not hold the other types of it
    let added_file = (
        "src/IsExternalInit.cs",
        "namespace System;\n\ninternal static class Added { }\n",
    );
    let read_result = read_files("quality", &[INVOICE_FILE, added_file, (SERVICE_PATH, service_text)]);
    assert_eq!(
        list_unresolved(&read_result, SERVICE_PATH),
        ["Acme.Billing.Prices (generated or missing type)"]
    );
}

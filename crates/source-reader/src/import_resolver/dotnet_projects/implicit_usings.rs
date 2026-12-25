//! Lists the usings that an SDK of .NET or a package adds to each file of a project that turns them on.

/// Lists the usings of every SDK. The last one counts since .NET 11, and an earlier project loses nothing by it.
const BASE_USINGS: [&str; 8] = [
    "System",
    "System.Collections.Generic",
    "System.IO",
    "System.Linq",
    "System.Net.Http",
    "System.Threading",
    "System.Threading.Tasks",
    "System.Net.Http.Json",
];

/// Lists the usings that the SDK for web apps adds.
const WEB_USINGS: [&str; 8] = [
    "Microsoft.AspNetCore.Builder",
    "Microsoft.AspNetCore.Hosting",
    "Microsoft.AspNetCore.Http",
    "Microsoft.AspNetCore.Routing",
    "Microsoft.Extensions.Configuration",
    "Microsoft.Extensions.DependencyInjection",
    "Microsoft.Extensions.Hosting",
    "Microsoft.Extensions.Logging",
];

/// Lists the usings that the SDK for background services adds.
const WORKER_USINGS: [&str; 4] = [
    "Microsoft.Extensions.Configuration",
    "Microsoft.Extensions.DependencyInjection",
    "Microsoft.Extensions.Hosting",
    "Microsoft.Extensions.Logging",
];

/// Lists the usings that the SDK for Blazor in the browser adds.
const BLAZOR_USINGS: [&str; 3] = [
    "Microsoft.Extensions.Configuration",
    "Microsoft.Extensions.DependencyInjection",
    "Microsoft.Extensions.Logging",
];

/// Lists the usings that Windows Forms adds.
const WINDOWS_FORMS_USINGS: [&str; 2] = ["System.Drawing", "System.Windows.Forms"];

/// Lists the usings that .NET MAUI adds.
const MAUI_USINGS: [&str; 18] = [
    "Microsoft.Extensions.DependencyInjection",
    "Microsoft.Maui",
    "Microsoft.Maui.Accessibility",
    "Microsoft.Maui.ApplicationModel",
    "Microsoft.Maui.ApplicationModel.Communication",
    "Microsoft.Maui.ApplicationModel.DataTransfer",
    "Microsoft.Maui.Authentication",
    "Microsoft.Maui.Controls",
    "Microsoft.Maui.Controls.Hosting",
    "Microsoft.Maui.Controls.Xaml",
    "Microsoft.Maui.Devices",
    "Microsoft.Maui.Devices.Sensors",
    "Microsoft.Maui.Dispatching",
    "Microsoft.Maui.Graphics",
    "Microsoft.Maui.Hosting",
    "Microsoft.Maui.Media",
    "Microsoft.Maui.Networking",
    "Microsoft.Maui.Storage",
];

/// Lists the usings that the host project of Aspire has from its package or its SDK.
const ASPIRE_HOST_USINGS: [&str; 2] = ["Aspire.Hosting", "Aspire.Hosting.ApplicationModel"];

/// Lists the usings that the build files of a package add. A package with a longer name, such as `Sentry.AspNetCore`,
/// adds the usings of `Sentry` too. The list holds only packages that apps use.
const PACKAGE_USINGS: [(&str, &[&str]); 5] = [
    ("aspire.hosting.apphost", &ASPIRE_HOST_USINGS),
    ("nservicebus", &["NServiceBus"]),
    (
        "reactiveui",
        &["ReactiveUI.Binding", "ReactiveUI.Binding.ObservableForProperty"],
    ),
    ("sentry", &["Sentry"]),
    (
        "umbraco.cms",
        &["Umbraco.Cms.Core.DependencyInjection", "Umbraco.Extensions"],
    ),
];

/// Lists the usings that WPF takes away, because its own types have the same names.
const WPF_REMOVED_USINGS: [&str; 2] = ["System.IO", "System.Net.Http"];

/// Says what a project is built with.
#[derive(Clone, Copy, Debug)]
pub(super) struct ProjectSdk<'project> {
    /// Names the SDK as the project writes it, such as `Microsoft.NET.Sdk.Web`.
    pub sdk_name: &'project str,
    /// Says whether the project uses Windows Forms.
    pub has_windows_forms: bool,
    /// Says whether the project uses WPF.
    pub has_wpf: bool,
    /// Says whether the project uses .NET MAUI.
    pub has_maui: bool,
}

/// Lists the usings that a project's SDK adds to each of its files.
pub(super) fn list_implicit_usings(project_sdk: ProjectSdk<'_>) -> Vec<&'static str> {
    // a name can end with a version, such as `Microsoft.NET.Sdk.Web/10.0.100`
    let sdk_name = project_sdk.sdk_name.split('/').next().unwrap_or_default().trim();
    let sdk_usings: &[&str] = match sdk_name.to_ascii_lowercase().as_str() {
        "microsoft.net.sdk.web" => &WEB_USINGS,
        "microsoft.net.sdk.worker" => &WORKER_USINGS,
        "microsoft.net.sdk.blazorwebassembly" => &BLAZOR_USINGS,
        "aspire.apphost.sdk" => &ASPIRE_HOST_USINGS,
        _ => &[],
    };

    // WPF takes some of the usings away that every SDK adds
    let is_added_using = |base_using: &&str| !project_sdk.has_wpf || !WPF_REMOVED_USINGS.contains(base_using);
    let mut implicit_usings: Vec<&str> = BASE_USINGS.iter().copied().filter(is_added_using).collect();
    implicit_usings.extend(sdk_usings);

    // each library for windows and screens has a switch of its own
    if project_sdk.has_windows_forms {
        implicit_usings.extend(WINDOWS_FORMS_USINGS);
    }
    if project_sdk.has_maui {
        implicit_usings.extend(MAUI_USINGS);
    }
    implicit_usings
}

/// Lists the usings that a package adds to the files of the projects that reference it, by its name in lower case.
pub(super) fn list_package_usings(package_name: &str) -> &'static [&'static str] {
    let brings_in = |added_name: &str| {
        let name_after_prefix = package_name.strip_prefix(added_name);
        name_after_prefix
            .is_some_and(|name_after_prefix| name_after_prefix.is_empty() || name_after_prefix.starts_with('.'))
    };

    // take the usings of the first name that fits
    let package_usings = PACKAGE_USINGS.iter().find(|(added_name, _)| brings_in(added_name));
    package_usings.map_or(&[], |(_, added_usings)| added_usings)
}

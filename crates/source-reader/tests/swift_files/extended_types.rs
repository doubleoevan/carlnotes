//! Checks the types that an extension declares inside a type outside the repository.

use crate::support::{list_calls, list_references, read_files};

#[test]
fn a_type_inside_a_framework_type_has_its_members() {
    // a Vapor server keeps its stores like this
    let source_files = [
        (
            "Sources/App/Repositories.swift",
            "import Vapor

extension Application {
    struct Repositories { let application: Application }
    var repositories: Repositories { .init(application: self) }
}
",
        ),
        (
            "Sources/App/UserRepository.swift",
            "import Vapor

protocol UserRepository { func find(id: UUID) async throws -> User? }

extension Application.Repositories {
    var users: UserRepository { DatabaseUserRepository(database: application.db) }
}
",
        ),
        (
            "Sources/App/UserController.swift",
            "import Vapor

struct UserController {
    func show(request: Request) async throws -> User {
        let users = request.application.repositories.users
        guard let user = try await users.find(id: UUID()) else { throw Abort(.notFound) }
        return user
    }
}
",
        ),
    ];
    let read_result = read_files("performance", &source_files);

    // the second extension continues the type of the first one, and its property gives the repository
    assert_eq!(
        list_calls(&read_result, "Sources/App/UserController.swift"),
        ["find Sources/App/UserRepository.swift:6"]
    );
    assert_eq!(
        list_references(&read_result, "Sources/App/UserController.swift"),
        ["Sources/App/Repositories.swift", "Sources/App/UserRepository.swift"]
    );
    assert_eq!(
        list_references(&read_result, "Sources/App/UserRepository.swift"),
        ["Sources/App/Repositories.swift"]
    );
}

#[test]
fn a_type_of_an_extension_gives_a_value_its_members() {
    // Leave generated mocks without a declaration file.
    let source_files = [
        (
            "Sources/ServiceMock.swift",
            "extension ServiceMock {
    struct Configuration {
        var names: [String] = []
        static var populated: Configuration { Configuration(names: [\"first\"]) }
        static let empty = Configuration()
    }
    convenience init(_ configuration: Configuration) { self.init() }
}
",
        ),
        (
            "Sources/Screen.swift",
            "func show() {
    _ = ServiceMock(.populated)
    _ = ServiceMock(.init(names: []))
    _ = ServiceMock(ServiceMock.Configuration.populated)
    _ = ServiceMock()
    _ = ServiceMock(.plain)
}
",
        ),
    ];
    let read_result = read_files("performance", &source_files);

    // a value of the configuration shows the initializer of the extension
    assert_eq!(
        list_calls(&read_result, "Sources/Screen.swift"),
        [
            "ServiceMock Sources/ServiceMock.swift:2",
            "Configuration Sources/ServiceMock.swift:3",
            "ServiceMock Sources/ServiceMock.swift:3",
            "ServiceMock Sources/ServiceMock.swift:4",
        ]
    );
}

//! Checks a repository that holds a framework itself, and the code of a framework that sets up a database.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, list_page_checks_beside};
use crate::support::{list_checks, read_files};

#[test]
fn finds_the_queries_of_a_library_that_the_repository_holds() {
    let connection_text = r"<?php
namespace OCP;

interface IDBConnection {
    public function executeStatement(string $sql, array $params = []): int;
}
";
    let page_text = r"<?php
namespace OC;

use OCP\IDBConnection;

class ShareUpdater {
    public function __construct(private IDBConnection $connection, private ShareLog $shareLog) {}

    public function accept(array $shareIds): void {
        foreach ($shareIds as $shareId) {
            $this->connection->executeStatement('UPDATE share SET accepted = 1 WHERE id = ?', [$shareId]);
            $this->shareLog->executeStatement('accepted');
        }
    }
}

class ShareLog implements IDBConnection {
    public function executeStatement(string $sql, array $params = []): int { return strlen($sql); }
}
";
    assert_eq!(
        list_page_checks_beside(&[("lib/public/IDBConnection.php", connection_text)], page_text),
        ["loopQuery:11 PHP IDBConnection->executeStatement"]
    );
}

#[test]
fn leaves_out_the_migrations_of_each_framework() {
    let migration_parents = [
        "extends \\yii\\db\\Migration",
        "extends \\craft\\db\\Migration",
        "extends \\CDbMigration",
        "extends \\CodeIgniter\\Database\\Migration",
        "extends \\CI_Migration",
        "extends \\Migrations\\BaseMigration",
        "extends \\October\\Rain\\Database\\Updates\\Migration",
        "extends \\OCP\\Migration\\SimpleMigrationStep",
        "implements \\OCP\\Migration\\IRepairStep",
        "implements \\TYPO3\\CMS\\Install\\Updates\\UpgradeWizardInterface",
        "implements \\Magento\\Framework\\Setup\\Patch\\DataPatchInterface",
    ];
    let list_candidates = |parent_text: &str| {
        let class_text = format!(
            "<?php\nclass FillStatus {parent_text} {{\n    public function up(PDO $pdo, array $ids) {{\n        \
             foreach ($ids as $id) {{ $pdo->query('UPDATE orders SET open = 1 WHERE id = ' . (int) $id); }}\n    }}\n}}\n"
        );
        let source_files = [
            (COMPOSER_PATH, COMPOSER_TEXT),
            ("app/FillStatus.php", class_text.as_str()),
        ];
        list_checks(&read_files("performance", &source_files), "app/FillStatus.php")
    };

    // expect a candidate for the same code in another class
    assert_eq!(list_candidates("extends Job"), ["loopQuery:4 PHP PDO->query"]);
    for migration_parent in migration_parents {
        assert!(list_candidates(migration_parent).is_empty(), "{migration_parent}");
    }
}

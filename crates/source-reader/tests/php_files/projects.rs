//! Holds the files that several tests read and reads them.

use source_reader::read_result::ReadResult;

use crate::support::{list_checks, read_files};

/// Names the Composer file of a project at the repository's root.
pub const COMPOSER_PATH: &str = "composer.json";

/// Holds the Composer file of a Laravel application.
pub const COMPOSER_TEXT: &str = r#"{"autoload": {"psr-4": {"App\\": "app/"}}}"#;

/// Names a service of the application.
pub const SERVICE_PATH: &str = "app/Services/OrderService.php";

/// Holds a service with one method on line 5.
pub const SERVICE_TEXT: &str = r"<?php
namespace App\Services;

class OrderService {
    public function total(int $id): int { return $id; }
}
";

/// Names a model of the application.
pub const ORDER_PATH: &str = "app/Models/Order.php";

/// Holds a model that belongs to a customer, has many items and uses a trait.
pub const ORDER_TEXT: &str = r"<?php
namespace App\Models;

use App\Models\Concerns\Payable;
use Illuminate\Database\Eloquent\Model;

class Order extends Model {
    use Payable;

    public function customer() { return $this->belongsTo(Customer::class); }

    public function items() { return $this->hasMany(Item::class); }
}
";

/// Names the trait of the model.
pub const PAYABLE_PATH: &str = "app/Models/Concerns/Payable.php";

/// Holds a trait with one method.
pub const PAYABLE_TEXT: &str = r"<?php
namespace App\Models\Concerns;

trait Payable {
    public function markPaid(): void {}
}
";

/// Names the model of a customer.
pub const CUSTOMER_PATH: &str = "app/Models/Customer.php";

/// Holds the model of a customer with one method of its own.
pub const CUSTOMER_TEXT: &str = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Customer extends Model {
    public function greet(): string { return 'hello'; }
}
";

/// Names the model of an item.
pub const ITEM_PATH: &str = "app/Models/Item.php";

/// Holds the model of an item that belongs to a product.
pub const ITEM_TEXT: &str = r"<?php
namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Item extends Model {
    public function product() { return $this->belongsTo(Product::class); }

    public function weigh(): int { return 1; }
}
";

/// Lists the files of an application with models.
pub const MODEL_FILES: [(&str, &str); 5] = [
    (COMPOSER_PATH, COMPOSER_TEXT),
    (ORDER_PATH, ORDER_TEXT),
    (PAYABLE_PATH, PAYABLE_TEXT),
    (CUSTOMER_PATH, CUSTOMER_TEXT),
    (ITEM_PATH, ITEM_TEXT),
];

/// Names the repository of the application's orders.
pub const REPOSITORY_PATH: &str = "app/Repositories/OrderRepository.php";

/// Names the file that a test reads beside the models.
pub const PAGE_PATH: &str = "app/page.php";

/// Reads one file beside the models and lists its Performance candidates.
pub fn list_page_checks(page_text: &str) -> Vec<String> {
    list_checks(&read_beside_models(&[(PAGE_PATH, page_text)]), PAGE_PATH)
}

/// Reads files beside the models for a Performance inspection.
pub fn read_beside_models(source_files: &[(&str, &str)]) -> ReadResult {
    let all_files = [MODEL_FILES.as_slice(), source_files].concat();
    read_files("performance", &all_files)
}

/// Reads one page beside other files of an application and lists its Performance candidates.
pub fn list_page_checks_beside(other_files: &[(&str, &str)], page_text: &str) -> Vec<String> {
    let own_files = [(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text)];
    let read_result = read_files("performance", &[&own_files, other_files].concat());
    list_checks(&read_result, PAGE_PATH)
}

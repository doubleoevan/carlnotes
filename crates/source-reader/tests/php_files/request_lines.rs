//! Checks the code that handles requests with no route: controllers, components, listeners, hooks and page scripts.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, PAGE_PATH};
use crate::support::{find_reading, read_files};

/// Reads one file and returns the lines that handle requests.
fn list_request_lines(page_text: &str) -> Vec<usize> {
    let read_result = read_files("performance", &[(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text)]);
    find_reading(&read_result, PAGE_PATH).source_file.routes.clone()
}

#[test]
fn lists_a_class_that_a_framework_calls_for_a_request() {
    let page_text = r"<?php
namespace App\Shop;

use CodeIgniter\RESTful\ResourceController;
use Illuminate\Contracts\Queue\ShouldQueue;
use Livewire\Component;
use Psr\Http\Server\MiddlewareInterface;
use yii\console\Controller as ConsoleController;

class OrderController {}
class Orders extends ResourceController {}
class OrderTable extends Component {}
class ReadOrders implements MiddlewareInterface {}
class OrderList {}
class SendOrders extends ConsoleController {}
class QueuedController implements ShouldQueue {}
interface AnyController {}
";
    assert_eq!(list_request_lines(page_text), [10, 11, 12, 13]);
}

#[test]
fn lists_a_class_by_its_namespace() {
    for (class_namespace, request_lines) in [
        ("App\\Listeners", vec![4]),
        ("App\\Http\\Middleware", vec![4]),
        ("App\\controllers\\Admin", vec![4]),
        ("App\\Services", vec![]),
    ] {
        let page_text = format!("<?php\nnamespace {class_namespace};\n\nclass SendOrder {{}}\n");
        assert_eq!(list_request_lines(&page_text), request_lines, "{class_namespace}");
    }
}

#[test]
fn prefers_the_routes_that_the_code_names() {
    let page_text = r"<?php
use Symfony\Component\Routing\Attribute\Route;

class OrderController {
    #[Route('/orders')]
    public function index() {}
}
";
    assert_eq!(list_request_lines(page_text), [5]);
}

#[test]
fn lists_a_script_that_reads_a_request() {
    let page_text = "<?php\nrequire 'shared.php';\n$orderId = (int) $_GET['id'];\necho $_POST['name'];\n";
    assert_eq!(list_request_lines(page_text), [3]);

    // expect no page for a function that reads a request
    let function_text = "<?php\nfunction page() {\n    return $_GET['id'];\n}\n$folder = $_SERVER['argv'][1];\n";
    assert!(list_request_lines(function_text).is_empty());
}

#[test]
fn lists_the_hooks_that_a_page_view_runs() {
    let page_text = r"<?php
add_action('template_redirect', 'send_visitor');
add_action('wp_ajax_orders', 'list_orders');
add_filter('the_content', 'add_orders');
add_shortcode('orders', 'show_orders');
add_action('shop_nightly_cleanup', 'clean_up');
add_action($hookName, 'clean_up');
wp_schedule_event(time(), 'daily', 'shop_nightly_cleanup');
";
    assert_eq!(list_request_lines(page_text), [2, 3, 4, 5]);
}

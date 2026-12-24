//! Checks the queries of frameworks besides Laravel and Symfony: Yii, CodeIgniter, CakePHP, Drupal, Moodle and others.

use crate::projects::list_page_checks_beside;

#[test]
fn finds_the_queries_of_yii() {
    let order_text = r"<?php
namespace App\Models;

use yii\db\ActiveRecord;

class Order extends ActiveRecord {
    public function getCustomer() { return $this->hasOne(Customer::class, ['id' => 'customer_id']); }
}
";
    let customer_text = "<?php\nnamespace App\\Models;\n\nclass Customer extends \\yii\\db\\ActiveRecord {}\n";
    let page_text = r"<?php
namespace App;

use App\Models\Order;
use Yii;

function report(array $orderIds): void {
    foreach (Order::find()->limit(20)->all() as $order) {
        echo $order->customer->name;
    }
    foreach (Order::find()->with('customer')->limit(20)->all() as $order) {
        echo $order->customer->name;
    }
    foreach ($orderIds as $orderId) {
        $order = Order::findOne($orderId);
        $order->save();
        $openOrders = Order::find();
        Yii::$app->db->createCommand('UPDATE orders SET seen = 1 WHERE id = :id', [':id' => $orderId])->execute();
    }
    $allOrders = Order::find()->where(['open' => 1])->all();
}
";
    let model_files = [
        ("app/Models/Order.php", order_text),
        ("app/Models/Customer.php", customer_text),
    ];
    assert_eq!(
        list_page_checks_beside(&model_files, page_text),
        [
            "loopQuery:9 PHP Order->customer",
            "loopQuery:15 PHP Order::findOne",
            "loopQuery:16 PHP Order->save",
            "loopQuery:18 PHP Connection->createCommand->execute",
            "unboundedRead:20 PHP Order::find->where->all",
        ]
    );
}

#[test]
fn follows_the_models_and_the_database_of_codeigniter() {
    let model_text = r"<?php
class Order_model extends CI_Model {
    public function get_order($order_id) {
        return $this->db->get_where('orders', array('id' => $order_id))->row();
    }
}
";
    let page_text = r"<?php
class Orders extends CI_Controller {
    public function index($order_ids) {
        $this->load->model('order_model');
        foreach ($order_ids as $order_id) {
            $orders[] = $this->order_model->get_order($order_id);
            $this->db->where('id', $order_id)->update('orders', array('seen' => 1));
        }
        return $this->db->get('orders')->result();
    }
}
";
    assert_eq!(
        list_page_checks_beside(&[("app/Order_model.php", model_text)], page_text),
        [
            "loopQuery:6 PHP Order_model->get_order",
            "loopQuery:7 PHP CI_DB_query_builder->where->update",
            // expect no candidate for the class `Orders` of the page, which `get('orders')` does not return
            "unboundedRead:9 PHP CI_DB_query_builder->get->result",
        ]
    );
}

#[test]
fn reads_the_tables_of_cakephp() {
    let table_text = "<?php\nnamespace App\\Model\\Table;\n\nclass OrdersTable extends \\Cake\\ORM\\Table {}\n";
    let page_text = r"<?php
namespace App\Controller;

/**
 * @property \App\Model\Table\OrdersTable $Orders
 * @property \App\Model\Entity\Order $order
 */
class OrdersController extends AppController {
    public function index(array $orderIds): void {
        foreach ($orderIds as $orderId) {
            $order = $this->Orders->get($orderId);
            $this->fetchTable('Notes')->find()->where(['order_id' => $orderId])->first();
        }
        $openOrders = $this->Orders->find()->where(['open' => true])->all();
        $lastOrders = $this->Orders->find()->orderByDesc('id')->limit(5);
        $this->order->save();
    }
    public function report(): array {
        return $this->Orders->find()->toArray();
    }
}
";
    assert_eq!(
        list_page_checks_beside(&[("app/Model/Table/OrdersTable.php", table_text)], page_text),
        [
            "loopQuery:11 PHP OrdersTable->get",
            "loopQuery:12 PHP Table->find->where->first",
            // expect no candidate for another query of a function that limits one of them
            "unboundedRead:19 PHP OrdersTable->find->toArray",
        ]
    );
}

#[test]
fn finds_the_queries_of_drupal_entities() {
    let page_text = r"<?php
use Drupal\Core\Controller\ControllerBase;
use Drupal\node\Entity\Node;

class OrderController extends ControllerBase {
    public function close(array $ids) {
        $orders = $this->entityTypeManager()->getStorage('node')->loadMultiple($ids);
        foreach ($orders as $order) {
            $order->set('closed', TRUE)->save();
            $order->save();
        }
        foreach ($ids as $id) {
            $node = Node::load($id);
        }
    }
    public function report() {
        return Node::loadMultiple();
    }
    public function count() {
        return \Drupal::entityQuery('node')->condition('type', 'order')->count()->execute();
    }
    public function names() {
        return \Drupal::entityQuery('node')->condition('type', 'order')->execute();
    }
}
";
    assert_eq!(
        list_page_checks_beside(&[], page_text),
        [
            "loopQuery:9 PHP EntityInterface->save",
            "loopQuery:10 PHP EntityInterface->save",
            "loopQuery:13 PHP Node::load",
            "unboundedRead:17 PHP Node::loadMultiple",
            "unboundedRead:23 PHP Drupal::entityQuery->condition->execute",
        ]
    );
}

#[test]
fn reads_the_shared_database_of_moodle() {
    let page_text = r"<?php
$notes = $DB->get_records('notes', null, 'id', '*', 0, 20);

function list_orders(array $ids) {
    global $DB;
    foreach ($ids as $id) {
        $order = $DB->get_record('orders', ['id' => $id]);
    }
    return $DB->get_records('orders');
}

function list_page() {
    global $DB, $OUTPUT;
    $OUTPUT->get_records('orders');
    return $DB->get_records('orders', null, 'id', '*', 0, 20);
}
";
    assert_eq!(
        list_page_checks_beside(&[], page_text),
        [
            "loopQuery:7 PHP moodle_database->get_record",
            "unboundedRead:9 PHP moodle_database->get_records",
        ]
    );
}

#[test]
fn takes_a_limit_from_an_argument_a_later_call_or_a_text() {
    let page_text = r"<?php
use CodeIgniter\Database\BaseConnection;
use Joomla\Database\DatabaseInterface;
use MongoDB\Collection;

class OrderList {
    public function __construct(private BaseConnection $db, private DatabaseInterface $joomla, private Collection $orders) {}

    public function listAll(): array { return $this->db->table('orders')->get()->getResult(); }
    public function listFew(): array { return $this->db->table('orders')->get(20)->getResult(); }
    public function listByText(string $text): array { return $this->db->query($text)->getResult(); }
    public function listTables(): array { return $this->db->query('SHOW TABLES')->getResult(); }
    public function listUpdated(): array {
        $this->db->query('UPDATE orders SET seen = 1');
        return $this->db->table('orders')->get()->getResultArray();
    }

    public function listRows($query): array { return $this->joomla->setQuery($query)->loadObjectList(); }
    public function listPage($query): array { return $this->joomla->setQuery($query, 0, 20)->loadObjectList(); }
    public function listLimited(): array {
        $query = $this->joomla->getQuery(true)->select('*')->from('#__orders');
        $query->setLimit(20);
        return $this->joomla->setQuery($query)->loadObjectList();
    }

    public function listDocuments(): array { return $this->orders->find(['open' => true])->toArray(); }
    public function listTen(): array { return $this->orders->find([], ['limit' => 10])->toArray(); }
}
";
    assert_eq!(
        list_page_checks_beside(&[], page_text),
        [
            "unboundedRead:9 PHP BaseConnection->table->get->getResult",
            "unboundedRead:15 PHP BaseConnection->table->get->getResultArray",
            "unboundedRead:18 PHP DatabaseInterface->setQuery->loadObjectList",
            "unboundedRead:26 PHP Collection->find->toArray",
        ]
    );
}

#[test]
fn tells_a_whole_table_from_a_few_rows_in_each_library() {
    let order_text = "<?php\nnamespace App;\n\nclass Orders extends \\CodeIgniter\\Model {}\n";
    let list_read_checks = |read_code: &str| {
        let page_text = format!(
            r"<?php
namespace App;

use Hyperf\DbConnection\Db as HyperfDb;
use Illuminate\Database\Capsule\Manager as Capsule;
use Laminas\Db\TableGateway\TableGatewayInterface;
use Medoo\Medoo;
use Nette\Database\Explorer;
use think\facade\Db as ThinkDb;
use TYPO3\CMS\Core\Database\ConnectionPool;

function read(Orders $orders, TableGatewayInterface $table, Medoo $medoo, Explorer $explorer, ConnectionPool $pool) {{
    return {read_code};
}}
"
        );
        list_page_checks_beside(&[("app/Orders.php", order_text)], &page_text)
    };
    for (whole_read, limited_read) in [
        ("$orders->findAll()", "$orders->findAll(20)"),
        (
            "$medoo->select('orders', '*')",
            "$medoo->select('orders', '*', ['LIMIT' => 20])",
        ),
        (
            "$explorer->table('orders')->fetchAll()",
            "$explorer->table('orders')->limit(20)->fetchAll()",
        ),
        ("$table->select()", "$table->insert([])"),
        (
            "$pool->getQueryBuilderForTable('orders')->select('*')->from('orders')->executeQuery()->fetchAllAssociative()",
            "$pool->getQueryBuilderForTable('orders')->select('*')->from('orders')->setMaxResults(20)->executeQuery()",
        ),
        (
            "Capsule::table('orders')->get()",
            "Capsule::table('orders')->limit(20)->get()",
        ),
        (
            "HyperfDb::table('orders')->get()",
            "HyperfDb::table('orders')->limit(20)->get()",
        ),
        (
            "ThinkDb::name('orders')->select()",
            "ThinkDb::name('orders')->limit(20)->select()",
        ),
    ] {
        let whole_checks = list_read_checks(whole_read);
        assert!(
            whole_checks.len() == 1 && whole_checks[0].starts_with("unboundedRead:13 "),
            "{whole_read}: {whole_checks:?}"
        );
        assert_eq!(list_read_checks(limited_read), Vec::<String>::new(), "{limited_read}");
    }
}

#[test]
fn knows_a_framework_that_the_repository_holds() {
    // declare the framework's own class, which the read finds instead of a name outside it
    let framework_text = "<?php\nclass CI_Model {}\n";
    let model_text = r"<?php
class Note_model extends CI_Model {
    public function get_notes($order_id) {
        return $this->db->get_where('notes', array('order_id' => $order_id), 20)->result();
    }
}
";
    let page_text = r"<?php
class Order_model extends CI_Model {
    public function list_notes($order_ids) {
        $this->load->model('note_model');
        foreach ($order_ids as $order_id) {
            $notes[] = $this->note_model->get_notes($order_id);
        }
        return $notes;
    }
}
";
    let other_files = [
        ("system/core/Model.php", framework_text),
        ("app/Note_model.php", model_text),
    ];
    assert_eq!(
        list_page_checks_beside(&other_files, page_text),
        ["loopQuery:6 PHP Note_model->get_notes"]
    );
}

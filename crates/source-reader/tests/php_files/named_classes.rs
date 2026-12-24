//! Checks the queries of classes that a framework finds by a name or creates itself.

use crate::projects::list_page_checks_beside;

#[test]
fn finds_a_table_of_cakephp_by_its_name() {
    let table_text = r"<?php
namespace App\Model\Table;

class OrdersTable extends \Cake\ORM\Table {
    public function list_open(): array { return $this->find()->where(['open' => true])->limit(5)->toArray(); }
}
";
    let page_text = r"<?php
namespace App\Controller;

use Cake\ORM\TableRegistry;

class OrdersController extends \Cake\Controller\Controller {
    public function index(array $orderIds): void {
        foreach ($orderIds as $orderId) {
            $this->Orders->list_open();
            $this->fetchTable('Orders')->list_open();
            TableRegistry::getTableLocator()->get('Orders')->list_open();
            $this->fetchTable('Notes')->newEntity(['order_id' => $orderId]);
        }
    }
    public function view(int $orderId): array {
        $openOrder = $this->Orders->find()->first();
        return [$this->Orders->get($orderId)->toArray(), $openOrder->toArray()];
    }
    public function report(): array {
        $openOrder = $this->Orders->find()->first();
        return $this->fetchTable('Orders')->find()->where(['id >' => $openOrder->id])->toArray();
    }
}
";
    assert_eq!(
        list_page_checks_beside(&[("app/Model/Table/OrdersTable.php", table_text)], page_text),
        [
            "loopQuery:9 PHP OrdersTable->list_open",
            "loopQuery:10 PHP OrdersTable->list_open",
            "loopQuery:11 PHP OrdersTable->list_open",
            // expect no limit on another query of the function from a read of one row
            "unboundedRead:21 PHP OrdersTable->find->where->toArray",
        ]
    );
}

#[test]
fn types_the_objects_that_a_factory_of_magento_creates() {
    let model_text = r"<?php
namespace App\Model;

class Order extends \Magento\Framework\Model\AbstractModel {}
";
    let collection_text = r"<?php
namespace App\Model\ResourceModel\Order;

class Collection extends \Magento\Framework\Model\ResourceModel\Db\Collection\AbstractCollection {}
";
    let page_text = r"<?php
namespace App\Controller;

use App\Model\OrderFactory;
use App\Model\ResourceModel\Order\CollectionFactory;

class Close {
    public function __construct(private OrderFactory $orderFactory, private CollectionFactory $collectionFactory) {}

    public function execute(array $orderIds): array {
        foreach ($orderIds as $orderId) {
            $order = $this->orderFactory->create();
            $order->load($orderId);
            $order->save();
        }
        return $this->collectionFactory->create()->addFieldToFilter('open', 1)->getItems();
    }
    public function page(): array {
        return $this->collectionFactory->create()->setPageSize(20)->getItems();
    }
}
";
    let model_files = [
        ("app/Model/Order.php", model_text),
        ("app/Model/ResourceModel/Order/Collection.php", collection_text),
    ];
    assert_eq!(
        list_page_checks_beside(&model_files, page_text),
        [
            "loopQuery:13 PHP Order->load",
            "loopQuery:14 PHP Order->save",
            "unboundedRead:16 PHP Collection->addFieldToFilter->getItems",
        ]
    );
}

#[test]
fn knows_the_parent_that_october_registers() {
    // name `Model` with no namespace, as a plugin of October does. the parent of every model in CakePHP 2 has none
    // either
    let order_text = "<?php\nnamespace App\\Models;\n\nuse Model;\n\nclass Order extends Model {}\n";
    let page_text = r"<?php
class Page extends Model {}

function close(array $orderIds): void {
    foreach ($orderIds as $orderId) {
        $order = \App\Models\Order::find($orderId);
        $order->save();
        \App\Models\Order::create(['id' => $orderId]);
        Page::create(['id' => $orderId]);
    }
}
";
    assert_eq!(
        list_page_checks_beside(&[("app/Models/Order.php", order_text)], page_text),
        [
            "loopQuery:6 PHP Order::find",
            "loopQuery:7 PHP Order->save",
            "loopQuery:8 PHP Order::create",
        ]
    );
}

#[test]
fn follows_the_models_of_older_cakephp_and_yii_versions() {
    let app_model_text = "<?php\nclass AppModel extends Model {}\n";
    let note_text = r"<?php
class Note extends AppModel {
    public function latest($id) { return $this->find('first', array('conditions' => array('order_id' => $id))); }
}
";
    let order_text = r"<?php
class Order extends CActiveRecord {
    public static function model($className = __CLASS__) { return parent::model($className); }

    public function close() { return $this->updateAll(array('open' => 0), 'parent_id = ' . (int) $this->id); }
}
";
    let page_text = r"<?php
class OrdersController extends AppController {
    public function index($ids) {
        foreach ($ids as $id) {
            $this->Note->latest($id);
            $this->Note->create();
            $this->Note->save(array('order_id' => $id));
            ClassRegistry::init('Note')->deleteAll(array('order_id' => $id));
        }
        foreach (Order::model()->findAll(array('limit' => 20)) as $order) {
            Order::model()->findByPk($order->parent_id)->close();
            $order->setAttributes(array('seen' => 1));
            $order->save(false);
            Yii::app()->db->createCommand('select 1 from notes limit 1')->queryRow();
        }
    }
}
";
    let model_files = [
        ("app/Model/AppModel.php", app_model_text),
        ("app/Model/Note.php", note_text),
        ("app/models/Order.php", order_text),
    ];
    assert_eq!(
        list_page_checks_beside(&model_files, page_text),
        [
            "loopQuery:5 PHP Note->latest",
            "loopQuery:7 PHP Note->save",
            "loopQuery:8 PHP Note->deleteAll",
            "loopQuery:11 PHP Order->findByPk",
            "loopQuery:11 PHP Order->close",
            "loopQuery:13 PHP Order->save",
            "loopQuery:14 PHP Connection->createCommand->queryRow",
        ]
    );
}

#[test]
fn types_the_object_that_a_function_of_a_framework_returns() {
    // give a class the name of such a function, as the parent of every model in CakePHP 2 has
    let page_text = r"<?php
class Page extends Model {}

function close(array $orderIds): array {
    foreach ($orderIds as $orderId) {
        db('orders')->where('id', $orderId)->find();
        model('Order')->where('id', $orderId)->update(['open' => 0]);
        db_connect()->table('notes')->where('order_id', $orderId)->get();
        (new Page())->find($orderId);
    }
    return db('orders')->where('open', 1)->select();
}
";
    assert_eq!(
        list_page_checks_beside(&[], page_text),
        [
            "loopQuery:6 PHP Db->where->find",
            "loopQuery:7 PHP Model->where->update",
            "loopQuery:8 PHP BaseConnection->table->where->get",
            "unboundedRead:11 PHP Db->where->select",
        ]
    );
}

#[test]
fn reads_the_controller_of_codeigniter_in_a_library() {
    let model_text = r"<?php
class Order_model extends CI_Model {
    public function close($order_id) { $this->db->where('id', $order_id)->update('orders', array('open' => 0)); }
}
";
    let page_text = r"<?php
class Order_closer {
    protected $ci;
    public function __construct() { $this->ci =& get_instance(); }
    public function close_all($order_ids) {
        foreach ($order_ids as $order_id) {
            $this->ci->order_model->close($order_id);
            $this->ci->db->delete('notes', array('order_id' => $order_id));
            $this->ci->session->set_userdata('order', $order_id);
        }
    }
}
";
    assert_eq!(
        list_page_checks_beside(&[("application/models/Order_model.php", model_text)], page_text),
        [
            "loopQuery:7 PHP Order_model->close",
            "loopQuery:8 PHP CI_DB_query_builder->delete",
        ]
    );
}

#[test]
fn reads_a_property_that_the_code_sets_to_an_unknown_value() {
    // take the type of the property from the parent of the framework
    let base_text = r"<?php
namespace App\Models;

class BaseModel extends \CodeIgniter\Model {
    public function __construct() { $this->db = \Config\Services::sharedDatabase(); }
}
";
    let page_text = r"<?php
namespace App\Models;

class Stock extends BaseModel {
    public function change(array $amounts): void {
        foreach ($amounts as $itemId => $amount) {
            $this->db->table('stock')->where('item_id', $itemId)->update(['amount' => $amount]);
        }
    }
}
";
    assert_eq!(
        list_page_checks_beside(&[("app/Models/BaseModel.php", base_text)], page_text),
        ["loopQuery:7 PHP BaseConnection->table->where->update"]
    );
}

//! Checks each operation that runs a query text, with a text that can change and with a literal.

use crate::security_checks::{assert_call_candidates, list_security_checks};

#[test]
fn finds_a_query_text_of_laravel_that_can_change() {
    let file_head = r"<?php
use App\Models\Order;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB;
function run(ConnectionInterface $connection, $value) {";
    assert_call_candidates(
        "rawQuery",
        file_head,
        "'total desc'",
        &[
            "DB::select(ARGUMENT, [1])",
            "DB::connection('reports')->statement(ARGUMENT)",
            "DB::update(\"update orders set total = 1 where {ARGUMENT}\")",
            "DB::unprepared(ARGUMENT)",
            "$connection->selectOne(ARGUMENT)",
            "DB::table('orders')->whereRaw(ARGUMENT)->limit(5)->get()",
            "DB::table('orders')->select(DB::raw(ARGUMENT))->limit(5)->get()",
            "DB::table('orders')->fromRaw(ARGUMENT)",
            "DB::table('orders')->groupByRaw(ARGUMENT)",
            "DB::table('orders')->orHavingRaw(ARGUMENT)",
            "DB::table('orders')->where('paid', true)->orderByRaw('total ' . ARGUMENT)",
            "DB::table('orders')->selectRaw(expression: ARGUMENT)",
        ],
    );

    // bind the values of a query, as a method of the query does with the ones that it takes
    let page_text = r"<?php
use Illuminate\Support\Facades\DB;
use Illuminate\Http\Request;
class Report {
    private const TABLE = 'orders';
    private array $columns = ['id', 'total'];
    public function run(Request $request, array $ids, int $year) {
        DB::select('select * from orders where id = ?', [$request->input('id')]);
        DB::statement('truncate table ' . self::TABLE);
        DB::select('select * from orders where year = ' . $year);
        DB::select('select * from orders where year = ' . (int) $request->input('year'));
        DB::select('select * from orders where year = ' . $request->integer('year'));
        DB::select('select ' . implode(', ', $this->columns) . ' from orders');
        DB::select('select * from orders where id in (' . implode(',', array_fill(0, count($ids), '?')) . ')', $ids);
        DB::select('select * from orders where id in (' . implode(',', array_map('intval', $ids)) . ')');
        DB::select('select * from orders where id in (' . implode(',', array_map(fn ($id) => (int) $id, $ids)) . ')');
        DB::select('select * from orders where id in (' . implode(',', array_map(fn ($id) => trim($id), $ids)) . ')');
        DB::select('select * from orders where day = ' . now()->subDay()->format('Y-m-d'));
        DB::select('select * from orders where day = ' . DB::escape($request->input('day')));
        DB::table('orders')->where('total', $request->input('total'))->orderBy($request->input('sort'))->first();
        DB::select($request->boolean('all') ? 'select 1' : 'select 2');
        DB::table('orders')->whereRaw('total > ' . $request->input('total'))->first();
    }
}
";
    assert_eq!(
        list_security_checks(page_text),
        ["rawQuery:17 PHP DB::select", "rawQuery:22 PHP DB::table->whereRaw",]
    );
}

#[test]
fn finds_a_query_text_of_plain_php_and_wordpress_that_can_change() {
    let file_head = r"<?php
function run(PDO $database, mysqli $store, SQLite3 $file, wpdb $wpdb, $value) {";
    assert_call_candidates(
        "rawQuery",
        file_head,
        "'select 1'",
        &[
            "$database->query(ARGUMENT)",
            "$database->prepare('select * from orders order by ' . ARGUMENT)",
            "$database->exec(ARGUMENT)",
            "$store->query(ARGUMENT)",
            "$store->multi_query(ARGUMENT)",
            "$file->querySingle(ARGUMENT)",
            "$wpdb->get_results(ARGUMENT)",
            "$wpdb->query('delete from orders where id = ' . ARGUMENT)",
            "$wpdb->prepare('select * from orders order by ' . ARGUMENT, 3)",
            "mysqli_query($store, ARGUMENT)",
            "mysqli_multi_query($store, query: ARGUMENT)",
            "pg_query($store, ARGUMENT)",
            "pg_query('select * from orders where id = ' . ARGUMENT)",
            "sqlsrv_query($store, ARGUMENT)",
            "oci_parse($store, ARGUMENT)",
            "odbc_exec($store, ARGUMENT)",
            "db_query(ARGUMENT)",
        ],
    );

    // use an escaped value, a setting and the names of WordPress's tables, which are safe. a header arrives as a
    // setting too
    let page_text = r#"<?php
function run(PDO $database, mysqli $store, $value) {
    global $wpdb;
    $database->query('select * from orders where name = ' . $database->quote($value));
    $store->query("select * from orders where name = '" . $store->real_escape_string($value) . "'");
    mysqli_query($store, "select * from orders where name = '" . mysqli_real_escape_string($store, $value) . "'");
    $wpdb->get_results("select * from {$wpdb->posts} where id = 3");
    $table = $wpdb->prefix . 'orders';
    $wpdb->get_results($wpdb->prepare("select * from {$table} where name = %s", $value));
    $wpdb->get_results("select * from {$table} where name = '" . esc_sql($value) . "'");
    $wpdb->get_results("select * from {$table} where name = '" . sanitize_text_field($value) . "'");
    mysqli_query($store, 'select * from ' . getenv('ORDERS_TABLE') . ' where id = 3');
    mysqli_query($store, "select * from visits where address = '" . getenv('HTTP_CLIENT_IP') . "'");
}
"#;
    assert_eq!(
        list_security_checks(page_text),
        ["rawQuery:11 PHP wpdb->get_results", "rawQuery:13 PHP mysqli_query"]
    );
}

#[test]
fn finds_a_query_text_of_doctrine_and_other_frameworks_that_can_change() {
    let file_head = r"<?php
use CodeIgniter\Database\BaseConnection;
use Cake\Datasource\ConnectionManager;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\QueryBuilder;
use yii\db\Connection as YiiConnection;
use Drupal\Core\Database\Connection as DrupalConnection;
function run(
    Connection $connection, EntityManagerInterface $manager, QueryBuilder $builder, BaseConnection $db,
    YiiConnection $yii, DrupalConnection $drupal, $value
) {";
    assert_call_candidates(
        "rawQuery",
        file_head,
        "'select 1'",
        &[
            "$connection->executeQuery(ARGUMENT, [1])",
            "$connection->fetchAllAssociative('select * from orders order by ' . ARGUMENT)",
            "$connection->createQueryBuilder()->select('*')->where(ARGUMENT)",
            "$manager->createQuery(ARGUMENT)",
            "$manager->createNativeQuery(ARGUMENT, $mapping)",
            "$manager->getConnection()->executeStatement(ARGUMENT)",
            "$manager->createQueryBuilder()->from(Order::class, 'o')->andWhere('o.name = ' . ARGUMENT)",
            "$builder->orderBy(ARGUMENT)",
            "$db->query(ARGUMENT)",
            "$yii->createCommand(ARGUMENT)->queryAll()",
            "ConnectionManager::get('default')->execute(ARGUMENT)",
            "$drupal->query(ARGUMENT)",
            "Drupal::database()->query(ARGUMENT)",
        ],
    );

    // write a condition with a placeholder, which binds its value
    let page_text = r"<?php
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\ORM\Mapping as ORM;
#[ORM\Entity] class Post {}
class PostRepository extends ServiceEntityRepository {
    public function __construct($registry) { parent::__construct($registry, Post::class); }
    private function findNewest() { return $this->createQueryBuilder('p')->setMaxResults(9); }
    public function search($title, $sort, int $page) {
        $this->findNewest()->addOrderBy('p.' . $sort);
        $query = $this->createQueryBuilder('p');
        $query->andWhere('p.title = :title')->setParameter('title', $title);
        $query->andWhere($query->expr()->eq('p.title', ':title'));
        $query->andWhere($query->expr()->in('p.id', $this->findNewest()->getDQL()));
        $query->orderBy('p.' . $sort);
        $query->setMaxResults($page);
        $this->getEntityManager()->createQuery('select p from Post p order by p.' . $sort);
        $this->getEntityManager()->getConnection()->executeQuery('select * from posts order by ' . $sort);
        return $query->getQuery()->getResult();
    }
}
";
    assert_eq!(
        list_security_checks(page_text),
        [
            "rawQuery:9 PHP PostRepository->findNewest->addOrderBy",
            "rawQuery:14 PHP PostRepository->createQueryBuilder->andWhere->setParameter->andWhere->andWhere->orderBy",
            "rawQuery:16 PHP EntityManagerInterface->createQuery",
            "rawQuery:17 PHP Connection->executeQuery",
        ]
    );
}

#[test]
fn finds_a_value_that_a_condition_builder_writes_into_the_query() {
    let file_head = r"<?php
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use OCP\IDBConnection;
use TYPO3\CMS\Core\Database\Query\QueryBuilder;
function run(
    EntityManagerInterface $manager, Connection $connection, IDBConnection $nextcloud, QueryBuilder $typo, $value
) {
    $orders = $manager->createQueryBuilder()->from(Order::class, 'o');
    $rows = $connection->createQueryBuilder();
    $shares = $nextcloud->getQueryBuilder();";
    assert_call_candidates(
        "rawQuery",
        file_head,
        "':name'",
        &[
            "$orders->where($orders->expr()->eq('o.name', ARGUMENT))",
            "$orders->andWhere($orders->expr()->orX('o.paid = 1', $orders->expr()->like('o.name', ARGUMENT)))",
            "$rows->where($rows->expr()->eq('name', ARGUMENT))",
            "$rows->where($rows->expr()->in('name', ARGUMENT))",
            "$shares->where($shares->expr()->eq('name', ARGUMENT))",
            "$typo->where($typo->expr()->eq('name', ARGUMENT))",
        ],
    );

    // use a list of Doctrine's ORM, which quotes each value, and conditions of CakePHP, which binds every value
    let page_text = r"<?php
use Doctrine\ORM\EntityManagerInterface;
use OCP\IDBConnection;
class Orders {
    use \Cake\ORM\Locator\LocatorAwareTrait;

    public function run(EntityManagerInterface $manager, IDBConnection $nextcloud, string $name, array $ids) {
        $orders = $manager->createQueryBuilder()->from(Order::class, 'o');
        $orders->where($orders->expr()->eq('o.name', $orders->expr()->literal($name)));
        $orders->where($orders->expr()->in('o.id', $ids));
        $orders->where($orders->expr()->notIn('o.id', $ids));
        $orders->where($orders->expr()->isNull('o.name'));
        $shares = $nextcloud->getQueryBuilder();
        $shares->where($shares->expr()->eq('name', $shares->createNamedParameter($name)));
        $query = $this->fetchTable('Orders')->find();
        $query->where($query->newExpr()->eq('name', $name));
        $query->where($query->expr()->eq('name', $name));
    }
}
";
    assert_eq!(list_security_checks(page_text), [""; 0]);
}

#[test]
fn finds_a_query_text_on_an_object_with_no_declaration() {
    // set the connection in another file, so only the text says that the call reaches a database
    let page_text = r#"<?php
$name = $_GET['name'];
$connection->query("select * from orders where name = '$name'");
$connection->query('select * from orders where id = 5');
$connection->query("select * from orders where name = '" . $connection->real_escape_string($name) . "'");
$connection->query("select * from {$settings->table_name} where id = " . (int) $_GET['id']);
$connection->query('select * from ' . $connection->prefix() . 'orders where id = 5');
$statement = $connection->prepare("select * from orders where name = '$name'");
$text = $isPaid ? 'select * from orders where paid = 1' : 'select * from orders where name = ' . $name;
$connection->sql_query($text);
run_query("delete from orders where name = '$name'");
$log->info("Delete file from import $name");
$label = translate("Select a page from the list of $name");
$connection->getOne("select id from orders where name = '$name'");
$connection->dbQuery("select * from orders where name = '" . $connection->escapeString($name) . "'");
$connection->dbQuery("select * from {$settings->tableName} where id = 5");
$connection->dbQuery("select * from {$this->table_prefix}orders where id = 5");
function shop_query($text) {
    global $connection;
    return $connection->query($text);
}
shop_query("update orders set seen = 1 where name = '$name'");
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "rawQuery:3 PHP query",
            "rawQuery:8 PHP prepare",
            "rawQuery:10 PHP sql_query",
            "rawQuery:11 PHP run_query",
            "rawQuery:14 PHP getOne",
            "rawQuery:22 PHP shop_query",
        ]
    );
}

#[test]
fn follows_a_text_that_grows_behind_a_branch() {
    // set the connection in another file, so only the text says that the call reaches a database
    let page_text = r#"<?php
$text = 'select * from orders where paid = 1';
if ($_GET['name']) {
    $text .= " and name = '" . $_GET['name'] . "'";
}
$text .= ' order by id';
$connection->query($text);
$fixed_text = 'select * from orders where paid = 1';
if ($_GET['name']) {
    $fixed_text .= ' and name is not null';
}
$fixed_text .= ' order by id';
$connection->query($fixed_text);
"#;
    assert_eq!(list_security_checks(page_text), ["rawQuery:7 PHP query"]);
}

#[test]
fn finds_a_table_that_a_visitor_chooses() {
    let page_text = r#"<?php
use Illuminate\Http\Request;
function show(Request $request) {
    $connection->query("select * from {$request->table} where id = 5");
    $connection->query("select * from {$this->table} where id = 5");
}
"#;
    assert_eq!(list_security_checks(page_text), ["rawQuery:4 PHP query"]);
}

#[test]
fn finds_a_query_text_of_yii_joomla_and_other_libraries_that_can_change() {
    let file_head = r"<?php
use Illuminate\Database\Capsule\Manager as Capsule;
use Joomla\Database\DatabaseInterface;
use Laminas\Db\Adapter\Adapter;
use Laminas\Db\Sql\Literal;
use Medoo\Medoo;
use OCP\IDBConnection;
use think\facade\Db;
use yii\db\{Command, Expression, Query};
function run(
    CI_DB_query_builder $db, Adapter $adapter, Medoo $medoo, IDBConnection $nextcloud, moodle_database $moodle,
    DatabaseInterface $joomla, Command $command, Query $query, $value
) {";
    assert_call_candidates(
        "rawQuery",
        file_head,
        "'select 1'",
        &[
            "Capsule::select(ARGUMENT, [1])",
            "Db::query(ARGUMENT)",
            "Db::name('orders')->whereRaw(ARGUMENT)->limit(5)->select()",
            "$db->query(ARGUMENT)",
            "$adapter->query(ARGUMENT, [])",
            "$medoo->query(ARGUMENT)",
            "$nextcloud->executeQuery(ARGUMENT)",
            "$moodle->get_records_sql(ARGUMENT)",
            "$command->setSql(ARGUMENT)",
            "new Expression(ARGUMENT)",
            "new Literal(ARGUMENT)",
            "new Zend_Db_Expr(ARGUMENT)",
            "$query->where('name = ' . ARGUMENT)",
            "$joomla->getQuery(true)->select('*')->where('name = ' . ARGUMENT)",
        ],
    );
}

#[test]
fn counts_a_condition_only_if_the_code_builds_its_text() {
    let page_text = r#"<?php
namespace App\Controller;

use Joomla\Database\DatabaseInterface;
use OCP\IDBConnection;
use yii\db\Query;

class OrdersController {
    use \Cake\ORM\Locator\LocatorAwareTrait;

    public function run(DatabaseInterface $joomla, IDBConnection $nextcloud, Query $query, string $name) {
        $query->where($name);
        $query->where(['name' => $name]);
        $query->where('name = :name', [':name' => $name]);
        $query->where("name = '$name'");
        $joomla->getQuery(true)->where($joomla->quoteName('name') . ' = ' . $joomla->quote($name));
        $joomla->getQuery(true)->where($joomla->quoteName('name') . " = '$name'");
        $builder = $nextcloud->getQueryBuilder();
        $builder->where('name = ' . $builder->createNamedParameter($name));
        $builder->where('name = ' . $name);
        $orders = $this->fetchTable('Orders');
        $orders->find()->where(['name' => $name, 'city LIKE' => "%$name%", 'seen = 1']);
        $orders->find()->where(["name = '$name'"]);
    }
}
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "rawQuery:15 PHP Query->where->where->where->where",
            "rawQuery:17 PHP DatabaseInterface->getQuery->where",
            "rawQuery:20 PHP IDBConnection->getQueryBuilder->where->where",
            "rawQuery:23 PHP Table->find->where",
        ]
    );
}

#[test]
fn finds_a_query_text_of_older_frameworks_that_can_change() {
    let page_text = r#"<?php
class Order extends CActiveRecord {
    public static function model($className = __CLASS__) { return parent::model($className); }
}

class OrdersController extends AppController {
    public function run() {
        $name = $this->request->query['name'];
        ClassRegistry::init('Note')->query("SELECT * FROM notes WHERE name = '$name'");
        ClassRegistry::init('Note')->query('SELECT * FROM notes WHERE name = ?', array($name));
    }
    public function search() {
        $name = Yii::app()->request->getParam('name');
        $database = Yii::app()->db;
        $database->createCommand("SELECT * FROM orders WHERE name = '$name'")->queryAll();
        $database->createCommand('SELECT * FROM orders WHERE name = ' . $database->quoteValue($name))->queryAll();
        $database->createCommand()->select('*')->from('orders')->where("name = '$name'")->queryAll();
        $database->createCommand()->select('*')->from('orders')->where('name = :name', array(':name' => $name))->queryAll();
        Order::model()->findAll("name = '$name'");
        Order::model()->findAll('name = :name', array(':name' => $name));
        $criteria = new CDbCriteria();
        $criteria->addCondition("name = '$name'");
        $criteria->addCondition('name = :name');
    }
}
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "rawQuery:9 PHP AppModel->query",
            "rawQuery:15 PHP Connection->createCommand",
            "rawQuery:17 PHP Connection->createCommand->select->from->where",
            "rawQuery:19 PHP Order->findAll",
            "rawQuery:22 PHP CDbCriteria->addCondition",
        ]
    );
}

#[test]
fn counts_a_stored_value_no_matter_which_method_returns_the_rows() {
    let page_text = r#"<?php
class Order_model extends CI_Model {
    public function rename() {
        $row = $this->db->query('select * from orders limit 1')->row_array();
        $this->db->query("select * from notes where name = '" . $row['name'] . "' limit 1");
        $this->db->query("select * from notes where name = " . $this->db->escape($row['name']) . ' limit 1');
        foreach ($this->db->get('orders')->result() as $order) {
            $this->db->query("update notes set seen = 1 where name = '$order->name'");
        }
        $this->db->query('update orders set seen = ' . $this->db->affected_rows());
        $this->db->query('select * from orders where id = ' . $this->db->insert_id());
    }
}
"#;
    assert_eq!(
        list_security_checks(page_text),
        [
            "rawQuery:5 PHP CI_DB_query_builder->query",
            "rawQuery:8 PHP CI_DB_query_builder->query",
        ]
    );
}

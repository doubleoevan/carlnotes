# Spec Delta

## MODIFIED Requirements

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin and PHP SHALL have full support. The map SHALL include named
symbols with kinds and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside shared checks. Other
inspectable languages SHALL retain read-only support with their existing declarations, imports and signals.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript API, a Go service, a Python worker, a Rust crate and a Ruby script
- **THEN** TypeScript, Go, Python and Rust get ranged symbols and resolved imports
- **AND** Ruby keeps its earlier map entries and shared checks

#### Scenario: A file with a syntax error

- **WHEN** a TypeScript file has an unclosed brace
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Verify an async method

- **WHEN** two Python classes declare `load` and a finding names `Cart.load`
- **THEN** verification uses the named class and the method’s range from its leading comments and decorators through
  the last body line
- **AND** nested functions retain their own names, containers and ranges

#### Scenario: A Java service beside a Kotlin worker

- **WHEN** a selection holds a Java service, a Kotlin worker, a Kotlin script and a Scala script
- **THEN** the Java files, the Kotlin files and the Kotlin script are parsed as syntax, with ranged symbols and
  resolved imports
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Java or Kotlin file with a syntax error

- **WHEN** a Java file has an unclosed brace and a Kotlin file has an unfinished expression
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

#### Scenario: A PHP application beside a Ruby script

- **WHEN** a selection holds a Laravel application and a Ruby script
- **THEN** the PHP files get ranged symbols, resolved imports and calls
- **AND** Ruby keeps its earlier map entries and shared checks

#### Scenario: A PHP file with a syntax error

- **WHEN** one PHP file has an unclosed brace and another passes a named argument called `list:`, which PHP accepts and
  the grammar does not
- **THEN** both files are still mapped and checked
- **AND** the call that holds the `list:` argument keeps its class, its method and its line

## ADDED Requirements

### Requirement: PHP files are parsed and PHP templates are read as lines

The reader SHALL parse `.php` and `.phtml` files as PHP, with the HTML that sits between blocks of PHP, and Drupal's
`.module`, `.install`, `.theme`, `.profile`, `.engine` and `.inc` files too. A `.blade.php` or `.twig` file SHALL be
read as lines, SHALL NOT count as parsed and SHALL keep its line checks. PHP keywords SHALL match in any letter case.

#### Scenario: HTML between blocks of PHP

- **WHEN** a `.phtml` file opens a `foreach` in one block of PHP, prints HTML and closes the loop in another block
- **THEN** the loop is one syntax element and the code inside it is read as code of that loop

#### Scenario: A Blade file

- **WHEN** a selection holds `resources/views/orders/index.blade.php` with `@foreach`, `@php` and a `<?php` block
- **THEN** the file gets no symbols and no calls, and the result does not count it as read as syntax
- **AND** the line checks that apply to a file with no grammar still run on it

#### Scenario: A Drupal module

- **WHEN** a selection holds `modules/shop/shop.module` with `function shop_theme()`
- **THEN** the map lists `shop_theme` as a function of that file, and the file counts as read as syntax

#### Scenario: A keyword in capital letters

- **WHEN** an older file writes `CLASS Order EXTENDS Model` and `FUNCTION total()`
- **THEN** the map lists `Order` and `total` as it does for lower-case keywords

### Requirement: PHP symbols have kinds and ranges

For PHP the map SHALL list classes, interfaces, traits, enums, functions and methods. Each SHALL have its name, kind,
containing symbol and lines, from its first leading comment or attribute line through its closing line. A symbol SHALL
be exported unless it is `private`.

#### Scenario: A method below its comment and attribute

- **WHEN** `OrderController::index` spans lines 40 to 58 below a doc comment on lines 35 to 38 and `#[Route('/orders')]`
  on line 39
- **THEN** the map lists `index` as a method of `OrderController` from line 35 to line 58

#### Scenario: A trait and an enum

- **WHEN** a file declares a trait `HasTotals` with a method `total` and an enum `Status` with a method `label`
- **THEN** `HasTotals` is a trait, `Status` is an enum and each method names its container

#### Scenario: A method of an anonymous class

- **WHEN** a migration returns `new class extends Migration` with a method `up`
- **THEN** the map lists `up` as a method with its own lines, so a finding that names it can be verified

#### Scenario: A private method

- **WHEN** a class declares one `private` method and one method with no visibility word
- **THEN** the `private` method is not exported and the other one is

### Requirement: PHP names resolve as PHP resolves them

A PHP name SHALL resolve by its file's `namespace` and `use` statements. An unqualified class name SHALL resolve to an
import or to the current namespace, never to the global namespace. An unqualified function or constant SHALL fall back
to the global one. Class, function and method names SHALL match in any letter case.

#### Scenario: Grouped imports

- **WHEN** a file writes `use App\Services\{OrderService, Billing\InvoiceService as Invoices};` and
  `use function App\Support\money;`
- **THEN** `OrderService`, `Invoices` and a call of `money()` resolve to the declarations those statements name

#### Scenario: A class of the current namespace

- **WHEN** a file of the namespace `App\Reports` uses `Collection` with no import, and Laravel's `Collection` is known
- **THEN** the name is `App\Reports\Collection` and no rule reads it as Laravel's class

#### Scenario: A function of the global namespace

- **WHEN** a namespaced file calls `file_get_contents($url)` and the project declares no function of that name in the
  namespace
- **THEN** the call is PHP's own function
- **AND** a call of a function that the namespace does declare resolves to the project's function

#### Scenario: Two namespaces in one file

- **WHEN** a file declares two `namespace` blocks, each with its own `use` statements
- **THEN** each name resolves by the statements of its own block alone

### Requirement: PHP classes resolve through Composer's autoload rules

A class name SHALL resolve to selected files alone by the `autoload` and `autoload-dev` rules of `composer.json`: the
longest PSR-4 prefix and each of its folders, shorter prefixes, then PSR-0. The file's own project SHALL decide first,
then the projects it requires, then every other one. A class that no rule finds SHALL resolve to the one selected file
that declares it.

#### Scenario: The longest prefix

- **WHEN** `composer.json` maps `App\` to `app/` and `App\Billing\` to `modules/billing/src/`
- **THEN** `App\Billing\Invoice` resolves to `modules/billing/src/Invoice.php`
- **AND** `App\Models\Order` resolves to `app/Models/Order.php`

#### Scenario: One prefix with several folders

- **WHEN** a framework's `composer.json` maps `Illuminate\Support\` to four folders and `Illuminate\` to one
- **THEN** each class resolves to the folder that holds its file

#### Scenario: PSR-0 and classmap

- **WHEN** a library maps `Legacy_` by PSR-0 to `lib/` and lists `database/` under `classmap`
- **THEN** `Legacy_Order_Total` resolves to `lib/Legacy/Order/Total.php`
- **AND** a class in a file of `database/` resolves to the file that declares it

#### Scenario: Two projects with one class name

- **GIVEN** `apps/shop` and `apps/admin` each declare `App\Models\Order`, and `apps/shop` requires `acme/catalog`,
  whose `composer.json` is in `packages/catalog`
- **WHEN** a file of `apps/shop` uses `App\Models\Order` and `Acme\Catalog\Product`
- **THEN** `Order` resolves to the file of `apps/shop` and `Product` to the file of `packages/catalog`

#### Scenario: A project with no Composer file

- **WHEN** a WordPress plugin has no `composer.json` and one selected file declares the class it uses
- **THEN** the name resolves to that file

#### Scenario: An ambiguous class

- **WHEN** two selected files declare the class and no rule prefers one
- **THEN** the file references each candidate, up to eight, and records no call

#### Scenario: A missing or generated class

- **WHEN** a file imports `App\Generated\OrderClient`, the project maps `App\` and no selected file holds the class
- **THEN** the import is recorded as unresolved with the reason that the class is generated or missing

#### Scenario: A class outside the selection

- **WHEN** a file imports `GuzzleHttp\Client`
- **THEN** the map records a package use and no unresolved import

### Requirement: PHP require and include paths link files

The reader SHALL resolve a `require` or `include` path built from literals, `__DIR__`, `dirname`, Laravel's path helpers
and constants that hold a folder. A relative path SHALL be tried from the file's own folder, then from its project's
root. A path that can change, or that names no selected file, SHALL give no edge and no unresolved import.

#### Scenario: A path from the file's own folder

- **WHEN** a script writes `require_once dirname(__FILE__, 2) . '/lib/orders.php'` and `require __DIR__ . '/boot.php'`
- **THEN** the script references both files
- **AND** a function that `lib/orders.php` declares resolves from the script's calls

#### Scenario: WordPress constants

- **WHEN** one file defines `ABSPATH` as `__DIR__ . '/'` and `WPINC` as `'wp-includes'`, and another requires
  `ABSPATH . WPINC . '/post.php'`
- **THEN** the second file references `wp-includes/post.php`
- **AND** a constant that two files define with different folders resolves nothing

#### Scenario: A constant that names another one

- **WHEN** a plugin defines `SHOP_FILE` as `__FILE__` and `SHOP_FOLDER` as `dirname(SHOP_FILE)`, and requires
  `SHOP_FOLDER . '/orders.php'`
- **THEN** the plugin references `orders.php` in its own folder
- **AND** the same holds if a file that is read later defines the first constant

#### Scenario: A path that can change

- **WHEN** a file writes `require $template` or `include "pages/{$page}.php"`
- **THEN** the map records no reference and no unresolved import for it

#### Scenario: Composer's own loader

- **WHEN** a script requires `__DIR__ . '/../vendor/autoload.php'`
- **THEN** the map records no reference and no unresolved import for it

### Requirement: A split read keeps PHP's edges

If the files of a selection are read in separate batches, a PHP class SHALL still resolve by its autoload path, and a
function SHALL still resolve to a file that Composer's `files` rule loads. A split read SHALL yield no candidate that a
whole read does not, unless a file outside the batch turns on Laravel's automatic eager loading, declares another
method that a called one can stand for, or holds the only proof that a value is fixed.

#### Scenario: A class in another batch

- **GIVEN** `OrderController.php` uses `App\Services\OrderService`, and the two files are read in separate batches
- **WHEN** only `OrderService.php` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `OrderController.php`

#### Scenario: A helper function that Composer loads

- **WHEN** `composer.json` lists `app/helpers.php` under `files` and a file of another batch calls `money()`, which
  `app/helpers.php` declares
- **THEN** the file references `app/helpers.php` and lists the call

#### Scenario: Links that end at their batch

- **WHEN** a class is found only by its declaration, a function sits in a file that no `files` rule loads, or a
  receiver's class is outside the batch
- **THEN** the split read records no edge and no candidate that depends on it
- **AND** a whole read of the same snapshot records them

### Requirement: A PHP call names a declaration that the reader found

The map SHALL record a PHP call only if the reader found the declaration of the called name in the resolved file, or in
a parent class or trait that a selected file of the batch declares. A call found in a parent or a trait SHALL name that
file, and the calling file SHALL reference it. A call on an interface SHALL name the interface's file.

#### Scenario: A promoted constructor parameter

- **WHEN** a controller declares `public function __construct(private OrderService $orders)` and calls
  `$this->orders->total($id)` on line 31, and `OrderService.php` declares `total`
- **THEN** the controller's entry references `OrderService.php` and lists the call with its line
- **AND** the entry of `OrderService.php` lists the controller as a caller

#### Scenario: A method of a parent class or a trait

- **WHEN** `$order->markPaid()` is called and only the trait `Payable`, which `Order` uses, declares `markPaid`
- **THEN** the call names `markPaid` and the trait's file, and the calling file references that file

#### Scenario: A method that no selected file declares

- **WHEN** code calls `Order::whereStatus('open')`, which Laravel handles through `__callStatic`, and `$order->save()`,
  which the framework's class declares
- **THEN** the map records neither call
- **AND** the file still references the file that declares `Order`

#### Scenario: A class that is created

- **WHEN** code writes `new OrderTotals($order)`
- **THEN** the call names `OrderTotals` and the file that declares it

#### Scenario: A callable that names a method

- **WHEN** a route file writes `[OrderController::class, 'index']`
- **THEN** the route file references `OrderController.php` and records no call

### Requirement: Facades and class aliases are re-exports

A call through an application facade SHALL name the method with the facade file's path, and the facade file SHALL
reference the class behind it. The class SHALL come from an accessor that returns `X::class` or a string that one
literal container binding maps to a class. A name that `class_alias` or `config/app.php` declares SHALL be recorded
under the aliased class with the declaring file's path. A framework facade SHALL be a package use.

#### Scenario: A facade with a class accessor

- **GIVEN** `app/Facades/Totals.php` extends Laravel's `Facade` and returns `OrderTotals::class` from
  `getFacadeAccessor()`
- **WHEN** a controller calls `Totals::forOrder($order)`
- **THEN** the call names `forOrder` with the path of `app/Facades/Totals.php`
- **AND** the facade's entry references the file that declares `OrderTotals`

#### Scenario: A facade with a string accessor

- **WHEN** the accessor returns `'totals'` and one provider binds `'totals'` to `OrderTotals`
- **THEN** the facade's entry references the file of `OrderTotals`
- **AND** two bindings of `'totals'` to different classes give no reference

#### Scenario: A class alias

- **GIVEN** `bootstrap/aliases.php` calls `class_alias(App\Services\OrderService::class, 'Orders')`
- **WHEN** a script calls `Orders::total($id)`
- **THEN** the call names `OrderService` with the path of `bootstrap/aliases.php`
- **AND** an entry of the `aliases` list of `config/app.php` gives the same result with that file's path

#### Scenario: A real-time facade

- **WHEN** a file imports `Facades\App\Services\OrderTotals` and calls `OrderTotals::forOrder($order)`
- **THEN** the call names `forOrder` and the file of `App\Services\OrderTotals`

#### Scenario: A framework facade

- **WHEN** a file calls `Illuminate\Support\Facades\Cache::get('totals')`
- **THEN** the call is a use of the framework's package and no call of a selected file
- **AND** in a file with no namespace, the short name `Cache` counts as the same facade if no selected file declares
  that class

### Requirement: A PHP receiver takes its type from a declaration

The reader SHALL type a PHP receiver only from a declaration or a rule file. A declaration is a typed parameter or
property, a `@var`, `@param` or `@return` comment, `new`, a static call of a class, a container read of `X::class` or
the return type of a resolved method. A rule file names what a library's members and functions give. A `foreach`
variable and the parameter of a collection's closure SHALL take the element type of their source.

#### Scenario: Rows of an Eloquent query

- **WHEN** code reads `$orders = Order::where('status', 'open')->latest()->get()` and then
  `foreach ($orders as $order)`
- **THEN** `$orders` holds rows of `Order` and `$order` has the type `Order`

#### Scenario: Rows that a repository returns

- **WHEN** `OrderRepository::open()` returns `Order::with('customer')->get()` and a controller loops over
  `$this->orders->open()`
- **THEN** the loop variable has the type `Order` with `customer` loaded

#### Scenario: A comment gives the element type

- **WHEN** a parameter `array $orders` has the comment `@param Order[] $orders` or `@param Collection<int, Order>`
- **THEN** a `foreach` variable over `$orders` has the type `Order`
- **AND** `Collection<int, Order|Customer>` gives `Order` too, because a union takes its first class

#### Scenario: An object that a library's method returns

- **WHEN** code calls `getDoctrine()`, `getEntityManager()` or `getPdo()` on any object, or `getManager()` or
  `getConnection()` on an entity manager
- **THEN** the result has the type of the manager, the connection or the `PDO` object that the method returns
- **AND** a query through it counts for Performance and for Security

#### Scenario: A receiver with no declaration

- **WHEN** a variable named `$orderRepository` has no declaration that gives it a type
- **THEN** the reader supplies no candidate and records no call for its uses

### Requirement: PHP checks use existing names

The reader SHALL supply PHP candidates with their existing check names, subjects, paths and lines, each from a resolved
type, a function or the text of a query, and never from a method name alone. It SHALL distinguish executable syntax
from strings, comments and HTML. A candidate alone SHALL NOT establish a finding. The map SHALL list the lines that
register a route or run a query.

#### Scenario: A line that looks like a route or a query

- **WHEN** a file calls `$request->get('/orders')`, `Cache::get('orders')`, `config()->get('app.name')`,
  `Route::get('/orders', [OrderController::class, 'index'])` and `DB::select($sql)`
- **THEN** its map entry lists the `Route::get` line as a route and the `DB::select` line as a query
- **AND** it lists no other line as either

#### Scenario: Routes of other frameworks

- **WHEN** a Symfony controller has `#[Route('/orders')]`, a Slim script calls `$app->get('/orders', $list)` on Slim's
  `App` and a WordPress plugin calls `register_rest_route('shop/v1', '/orders', $options)`
- **THEN** the map lists each line as a route

#### Scenario: Code that handles a request with no route

- **WHEN** a selection holds a CodeIgniter controller, a Laravel listener that is not queued, a script that reads
  `$_GET['page']` outside every function and a WordPress shortcode
- **THEN** the map lists the line of each class, of that read and of `add_shortcode` as a route
- **AND** a queued listener, a console controller, a service and a function that reads `$_GET` get no route line
- **AND** a file that registers a route itself lists only the routes that it registers

#### Scenario: Model calls

- **WHEN** code calls openai-php, Prism, LLPhant, `laravel/ai`, Anthropic's SDK, Gemini, the Bedrock runtime, Symfony
  AI, Neuron or the AI client of WordPress 7 through a client, an agent, a facade or a function of that library
- **THEN** the reader supplies `modelCall` at each call that sends a request
- **AND** a method of the same name on another class supplies none

#### Scenario: Workers and schedules

- **WHEN** a class implements Laravel's `ShouldQueue`, a file schedules a job, a class or method has Symfony's
  `#[AsMessageHandler]` or a script registers a queue consumer
- **THEN** the reader supplies `workerQueue` at that declaration or call
- **AND** the map lists the line under `jobs` for every inspection kind

#### Scenario: Quality structure

- **WHEN** a PHP method runs past the length limit and a PHP function reaches the nesting limit
- **THEN** Quality reports `functionStructure` for each

#### Scenario: Text rules on a parsed file

- **WHEN** a PHP file is parsed
- **THEN** its text rule candidates are the `release` matches alone

#### Scenario: A namespace that is named like a release

- **WHEN** files are `app/Deployment/Plan.php` and `deploy/production.php`, and each runs
  `exec('kubectl apply -f app.yml')`
- **THEN** only the second yields a `release` candidate

### Requirement: The text of a query proves a PHP query

A call SHALL count as a query on any object if one of its arguments is the text of a query and its name holds a word
such as `query`, `execute` or `getOne`, in any letter case. A call that prepares a query SHALL count for Security and
never for a loop. If only the text proves the query, the call SHALL yield `unboundedRead` only if it reads a whole
table.

#### Scenario: An object with no declaration

- **GIVEN** a script gets `$connection` from another file
- **WHEN** it calls `$connection->query("select * from orders where name = '$name'")`,
  `$connection->getOne("select id from orders where name = '$name'")` and its own `shop_query` with such a text
- **THEN** each yields `rawQuery`, and each yields `loopQuery` inside a loop

#### Scenario: A text that only starts like a query

- **WHEN** code calls `translate("Select a page from the list of $name")` or
  `$log->info("Delete file from import $name")`
- **THEN** neither yields a candidate

#### Scenario: A whole table and a few rows

- **WHEN** code calls `$connection->getAll('SELECT * FROM orders')` and
  `$connection->query('SELECT * FROM photos WHERE order_id = ' . (int) $id)`
- **THEN** only the first yields `unboundedRead`

### Requirement: PHP database checks read relations and bounds

The reader SHALL supply `loopQuery` for a query, a write or a lazy relation read inside a loop or a per-element closure,
and `unboundedRead` for a read of rows with no limit. It SHALL know Eloquent, Laravel's query builder, Doctrine, PDO,
mysqli, WordPress and the queries of the frameworks below. A relation that is already loaded SHALL stay clear. Code that
sets up a database SHALL get neither check.

#### Scenario: A lazy Eloquent relation

- **WHEN** a loop over rows of `Order` reads `$order->customer->name`, and `Order` declares `customer()` with
  `belongsTo(Customer::class)`
- **THEN** the database subject receives `loopQuery` at the line of the read
- **AND** `$orders->each(fn ($order) => $order->customer->name)` gives the same result

#### Scenario: A relation that is loaded

- **WHEN** the rows come from `with('customer')`, `with(['customer' => $filter])`, `load`, `loadMissing`,
  `fresh('customer')` or the model's `$with`, or an application turns on automatic eager loading
- **THEN** the read of `customer` yields no `loopQuery`
- **AND** a read of `items`, which the query did not load, still yields one unless automatic loading is on
- **AND** `with('items.product')` clears `items` and the `product` of each item

#### Scenario: Batched reads

- **WHEN** code reads rows with `chunk`, `chunkById`, `lazy` or `lazyById`
- **THEN** the read yields no `unboundedRead` and no `loopQuery`
- **AND** a lazy relation inside a loop over `cursor()` yields `loopQuery`, because `cursor` loads no relation ahead

#### Scenario: Eloquent reads with no limit

- **WHEN** code calls `Order::all()` or `Order::where('status', 'open')->get()`
- **THEN** each call yields `unboundedRead`
- **AND** a query with `limit`, `take`, `forPage`, `first`, `paginate`, `simplePaginate`, `cursorPaginate` or a
  `whereIn` list yields none
- **AND** neither does a query text that looks one row up by its key, such as `SELECT * FROM orders WHERE id = ?`

#### Scenario: Reads with no limit in other frameworks

- **WHEN** code calls `$this->orders->findAll()` on a CodeIgniter model, `Order::find()->all()` on a Yii record or
  `$this->Orders->find()->all()` on a CakePHP table
- **THEN** each call yields `unboundedRead`
- **AND** `findAll(20)`, `find()->limit(20)->all()` and a read in a function that calls `$query->setLimit(20)` yield
  none
- **AND** the reader knows the queries of CakePHP from version 2 on, CodeIgniter 3 and 4, Drupal, Hyperf, Joomla,
  Laminas and Zend, Magento, Moodle, Nette, Nextcloud, October and Winter, ThinkPHP, TYPO3, Yii 1 and 2, Medoo, MongoDB
  and Eloquent outside Laravel

#### Scenario: A class that a framework finds by a name

- **GIVEN** a CakePHP project declares `OrdersTable`, a Yii 1 project the record `Order` and a Magento module the model
  `Order` with a database resource
- **WHEN** a loop runs `$this->Orders->find()->all()` in a CakePHP controller, `Order::model()->findAll()` in Yii 1 or
  `$this->orderFactory->create()->load($id)` in Magento
- **THEN** each call yields `loopQuery`
- **AND** `first()` limits only its own chain, so another `find()->all()` of the function yields `unboundedRead`

#### Scenario: A framework that the repository holds

- **WHEN** a repository holds CodeIgniter's own classes, and a model that extends its `CI_Model` runs
  `$this->db->get('orders')` in a loop
- **THEN** the call yields `loopQuery`, as it does if the framework is outside the selection
- **AND** the text `'orders'` names no class `Orders`

#### Scenario: The same method on another object

- **WHEN** a loop calls `Http::get($url)`, `Cache::get($key)`, `$request->get('page')` or `$collection->all()`
- **THEN** none of them yields `loopQuery` or `unboundedRead`

#### Scenario: Doctrine

- **WHEN** code calls `findAll()`, `findBy($criteria)` with no limit or `getResult()` on a query with no
  `setMaxResults`
- **THEN** each yields `unboundedRead`
- **AND** a getter of a `#[ORM\OneToMany]` or `#[ORM\ManyToOne]` property inside a loop over entities yields
  `loopQuery`
- **AND** a relation with `fetch: 'EAGER'`, a query that joins and selects the relation and
  `$order->getCustomer()->getId()` yield none

#### Scenario: Writes in a loop

- **WHEN** a loop calls `$order->save()`, `$pdo->exec($sql)`, `$statement->execute()` or `$entityManager->flush()`
- **THEN** each yields `loopQuery`
- **AND** a `flush()` that runs only for every hundredth row yields none

#### Scenario: Code that sets up a database

- **WHEN** a seeder, a model factory, a migration, a settings migration, or a repair step, an upgrade wizard or a patch
  of a listed framework reads or writes rows in a loop
- **THEN** the reader supplies no Performance candidate for it, because a migration that has run cannot be changed

#### Scenario: A property that only gets a value

- **WHEN** a loop over rows of `Order` writes `$order->customer = null`
- **THEN** the line yields no `loopQuery`
- **AND** `$order->customer->name = 'x'` yields one, because it reads `customer` first

### Requirement: PHP rows know which relations are loaded

The reader SHALL follow the loaded relations of PHP rows from the query to each use. A row that only a declaration types
SHALL bring each relation that the file of the declaration loads anywhere. A row that a route finds SHALL bring none. If
the reader cannot read which relations a call loads, all of them SHALL count as loaded.

#### Scenario: Rows of a declared type

- **GIVEN** a method takes `@param Collection<int, Order> $orders`, and another method of the file calls
  `Order::with('customer')`
- **WHEN** a loop over `$orders` reads `$order->customer->name` and `$order->items`
- **THEN** only the read of `items`, which the file loads nowhere, yields `loopQuery`

#### Scenario: A row from a route

- **WHEN** a public action of a controller or the closure of a route takes `Order $order` and loops over
  `$order->items`
- **THEN** a read of `$item->product` in the loop yields `loopQuery`
- **AND** so does the same read in a template or an API resource that gets `$order`

#### Scenario: Relations that code loads or sets later

- **WHEN** a model's method calls `$this->loadMissing('items.product')`, code calls `setRelation('customer', $customer)`
  on rows of a list or a relation is declared with `chaperone()`
- **THEN** a read of those relations in a loop of the same file yields no `loopQuery`

#### Scenario: Code that asks before it reads

- **WHEN** a function calls `$order->relationLoaded('customer')` and reads `$order->customer` in a loop, or a loop reads
  `$order->items_count ?? $order->items()->count()`
- **THEN** neither line yields `loopQuery`

#### Scenario: A relation that each round loads

- **WHEN** a loop calls `$order->loadMissing('customer')` on rows whose query loaded no relation
- **THEN** the call yields `loopQuery`
- **AND** it yields none if the query loaded `customer`

### Requirement: A PHP loop counts only if it repeats over data

A loop over a list that the code writes itself SHALL give no `loopQuery`, because the list does not grow with the data.
A list that code adds to SHALL count as data. A loop over batches of rows SHALL give none, and the condition of a
`while` SHALL count as code before the loop.

#### Scenario: A list in the code

- **WHEN** a loop with a query runs over an array of literals, a constant that holds one, the `cases()` of an enum of
  the repository or `collect(...)` of such a list
- **THEN** the query yields no `loopQuery`

#### Scenario: A list that code fills

- **WHEN** code writes `$ids = [];`, adds `$ids[] = $row->id` in one loop and runs a query for each of them in another
- **THEN** the query yields `loopQuery`
- **AND** so it does if a method of a class adds to a list that a property holds, or a call such as `array_push` changes
  the list
- **AND** so it does if the list starts as `collect()` and `push` adds to it

#### Scenario: Batches

- **WHEN** a loop over `array_chunk($ids, 500)` or `$rows->chunk(500)` runs one query for each part
- **THEN** the query yields no `loopQuery`

#### Scenario: A loop that looks for a free name

- **WHEN** code writes `while (Order::where('number', $number)->exists())`
- **THEN** the condition yields no `loopQuery`

### Requirement: A PHP loop counts a query one method down

A call in a loop over data SHALL yield `loopQuery` if the called function or method of the repository runs a query in
its own body. The candidate SHALL have the line of the call and SHALL name the path and the line of the query. If
several methods can run, at least half of them SHALL hold a query. A query two methods down SHALL NOT count.

#### Scenario: A method of a repository

- **WHEN** a `foreach` calls `$this->customers->find($id)`, and `CustomerRepository::find` returns `Customer::find($id)`
- **THEN** the call yields `loopQuery` at its line, with the path and the line of the query
- **AND** it yields none if `find` only calls another method that holds the query, or if the call is outside a loop

#### Scenario: Several classes behind one call

- **WHEN** the called method belongs to an interface, an abstract class or a class that others extend
- **THEN** the call yields `loopQuery` only if at least half of the methods that can run hold a query

#### Scenario: A method that keeps its rows

- **WHEN** the called method uses a cache, or holds the query in a closure that it returns or stores
- **THEN** the call yields no `loopQuery`

### Requirement: A PHP repository leads to the rows of its model

The reader SHALL follow a repository to its model, whether the project writes its base class or takes it from
`prettus/l5-repository`. Each call on a repository of that package SHALL start a query of its own. An object of a model
SHALL pass a method that the model does not declare on to a new query, as Eloquent does.

#### Scenario: A repository of a package

- **GIVEN** `OrderRepository` extends the package's `BaseRepository`, and its `model()` returns `Order::class`
- **WHEN** a loop calls `$this->orders->find($id)`, and code calls `$this->orders->limit(5)->get()` and then
  `$this->orders->all()`
- **THEN** `find` yields `loopQuery` and only `all()` yields `unboundedRead`
- **AND** a loop over `$this->orders->paginate(20)` that reads `$order->customer` yields `loopQuery`

#### Scenario: An interface with one class behind it

- **WHEN** `model()` returns an interface that one model implements, or code asks for an interface that one repository
  implements
- **THEN** the rows have the type of that model
- **AND** if several classes implement the interface or one that extends it, no relation read of the rows yields a
  candidate
- **AND** none does if several entities of Doctrine name one repository class

#### Scenario: A repository that the project writes

- **WHEN** a base class holds `protected Model $model`, and its method `find` returns `$this->model->find($id)`
- **THEN** a loop that calls `find` on a repository below it yields `loopQuery`
- **AND** `$this->model->all()` yields `unboundedRead`

#### Scenario: A query builder of a package

- **WHEN** a loop over `QueryBuilder::for(Order::class)->paginate(20)` of `spatie/laravel-query-builder` reads
  `$order->customer`
- **THEN** the read yields `loopQuery`
- **AND** it yields none after `QueryBuilder::for(Order::with('customer'))` or `allowedIncludes('customer')`

#### Scenario: A collection that names no model

- **WHEN** a method takes `Illuminate\Database\Eloquent\Collection $records` and deletes each record in a loop
- **THEN** the call of `delete` yields `loopQuery`

### Requirement: PHP request and fan-out checks read real limits

The reader SHALL supply `blockingRequest` for an HTTP request, a remote file read or a sleep that runs in request code,
and `unboundedRead` under Concurrency and jobs for concurrent work over input with no limit. A queued job, a console
command, a schedule, a seeder and a migration SHALL NOT be request code. Only a real limit SHALL clear a fan-out.

#### Scenario: An outgoing request in a controller

- **WHEN** a controller that a route reaches calls Guzzle's `request`, `Http::post`, Symfony's
  `HttpClientInterface::request`, `curl_exec`, `SoapClient` or the web client of another framework above
- **THEN** each yields `blockingRequest`
- **AND** the same call in a class that implements `ShouldQueue` or extends `Command` yields none

#### Scenario: A service behind a queued job

- **WHEN** a controller dispatches a queued job and only the job calls a service that sends an HTTP request
- **THEN** the finding pass gets no `blockingRequest` for the service
- **AND** it gets one if the controller calls the service itself

#### Scenario: A remote file

- **WHEN** a controller calls `file_get_contents('https://rates.example/today')` and
  `file_get_contents(storage_path('app/rates.json'))`
- **THEN** the first call yields `blockingRequest` and the second yields none

#### Scenario: A pool with no limit

- **WHEN** `Http::pool` or `Http::batch` starts a request for each element of a collection and sets no concurrency
- **THEN** the call yields `unboundedRead` under Concurrency and jobs
- **AND** `Http::pool($requests, concurrency: 5)`, `Http::batch($requests)->concurrency(5)` and a pool over a literal
  list yield none

#### Scenario: Guzzle promises

- **WHEN** code passes promises that it started for each element of a collection to `Utils::unwrap` or `Utils::settle`
- **THEN** the call yields `unboundedRead` under Concurrency and jobs
- **AND** Guzzle's `Pool` and `EachPromise` yield none, because they limit the requests in flight

### Requirement: PHP Security checks treat constants as literals

The reader SHALL supply the existing Security checks for PHP operations whose operand can change. A literal, a constant,
a setting, a number, a value escaped for that operation and a result that the read shows to be fixed SHALL stay clear. A
migration, a seeder and a factory SHALL yield no Security candidate. An observation SHALL name the operation and never
show an argument.

#### Scenario: A query built from a value

- **WHEN** text that holds a variable reaches `DB::select`, `whereRaw`, `orderByRaw`, `PDO::query`, `mysqli_query`,
  Doctrine's `createQuery` or `$wpdb->get_results`
- **THEN** each yields `rawQuery`
- **AND** the same call with a literal, with bound values or with `$wpdb->prepare(...)` yields none

#### Scenario: A condition that takes a text or a list

- **WHEN** a Yii query gets `where("name = '$name'")`, `where($condition)` or `where(['name' => $name])`
- **THEN** only the first call yields `rawQuery`, because the code builds its text

#### Scenario: A condition that a builder writes

- **WHEN** a query of Doctrine, DBAL, TYPO3 or Nextcloud gets `$query->expr()->eq('name', $name)` as its condition
- **THEN** it yields `rawQuery`, because the builder puts the value into the text of the query
- **AND** `':name'`, `literal($name)` and `createNamedParameter($name)` in the place of the value yield none
- **AND** `in('id', $ids)` of Doctrine's ORM yields none, because it quotes each value, and neither does CakePHP's
  builder, because it binds them

#### Scenario: Shell commands and code

- **WHEN** a value reaches `exec`, `shell_exec`, backticks, `Process::fromShellCommandline`, Laravel's
  `Process::command`, `eval`, `unserialize`, a changing `include` path or `extract($_GET)`
- **THEN** Security receives `shellCommand` or `dynamicCode` for each
- **AND** `escapeshellarg($name)`, `unserialize($data, ['allowed_classes' => false])` and `assert($value)` stay clear
- **AND** `unserialize($data, ['allowed_classes' => true])` yields `dynamicCode`, because it allows every class

#### Scenario: Code that the request names

- **WHEN** a script calls `$_GET['action']()`, `$page->$action()`, `Page::$action()` or `new $action($id)`, and
  `$action` holds a value of the request
- **THEN** each yields `dynamicCode`, because the visitor chooses the code that runs
- **AND** the same calls with a name that the code sets itself yield none

#### Scenario: Files and requests

- **WHEN** a value reaches `Storage::get`, `file_put_contents`, `response()->download`, `Http::get`, `curl_init` or the
  web client of Drupal, Joomla, Nextcloud, TYPO3, WordPress or Yii
- **THEN** Security receives `fileSystemPath` or `requestUrl` for each
- **AND** a request with a constant scheme and host yields none

#### Scenario: A picture, an archive or an XML file

- **WHEN** `getimagesize`, `ZipArchive::extractTo`, `DOMDocument::load` or `new DirectoryIterator` gets a path with
  `$_GET['photo']` or with a column of a row
- **THEN** each yields `fileSystemPath`
- **AND** the same call with any other path yields none, because code reads most of these files from a path of its own

#### Scenario: The host of a client

- **WHEN** `Http::baseUrl(...)`, Guzzle's `base_uri` option or `fsockopen` gets a host that a row holds or the request
  names
- **THEN** each yields `requestUrl`
- **AND** the same call with any other variable yields none, because most clients get their address from a setting

#### Scenario: A configured address or folder

- **WHEN** a request goes to `$this->baseUrl . '/orders/' . $id`, `self::HOST . '/orders/' . $id` or `'/orders/' . $id`,
  or through `wp_safe_remote_get($url)`, and code reads the file `$this->folder . '/settings.json'`
- **THEN** none of them yields a candidate
- **AND** `'http://' . $host . '/orders'`, `'https://api.example.com' . $path` and `$this->folder . $name` each yield
  one
- **AND** so do `$request->site . '/orders'` and `url($request->input('site'))`, because the visitor chooses the host
- **AND** so does `$scheme . '://' . $_GET['host']`, while `$scheme . '://api.example.com/' . $id` yields none

#### Scenario: A result that cannot change

- **WHEN** a query text holds the result of a method that returns a number or one of up to three fixed values, an enum's
  `value`, a row's `id`, `config('app.table')` or the argument of `%d` in a `sprintf` format
- **THEN** the query yields no candidate
- **AND** neither does a query with a property that its class gives fixed values alone
- **AND** such a query yields one if the class sets the property on another object, if some file gives a public property
  of its name a value that can change, or if a browser can set it, as every public property of a Livewire component

#### Scenario: A name that says a query value is safe

- **WHEN** a query text holds `$connection->escapeString($name)`, `$connection->quote($name)`, `$settings->tableName` or
  `$this->table_prefix`
- **THEN** the query yields no candidate, no matter what the object is
- **AND** a query text with `$request->table` yields one, because the visitor chooses the table

#### Scenario: A fixed file in a folder that can change

- **WHEN** code includes `$root . '/includes/header.php'` or writes `$folder . '/cache/orders.json'`
- **THEN** neither yields a candidate
- **AND** `$_GET['root'] . '/includes/header.php'` and `$folder . '/cache/' . $name` each yield one

#### Scenario: A file that a visitor or a row names

- **WHEN** code moves an upload to `'uploads/' . basename($_FILES['photo']['name'])`, or reads the path in a column of a
  fetched row
- **THEN** each yields `fileSystemPath`
- **AND** a move to `'uploads/' . (int) $_GET['id'] . '.jpg'` yields none

#### Scenario: A value straight from a request

- **WHEN** the value that a Security check finds holds `$_GET['sort']`, `$request->input('sort')`,
  `getenv('HTTP_X_SORT')`, `filter_input(INPUT_GET, 'sort')`, `file_get_contents('php://input')` or another value that
  the visitor sent
- **THEN** the candidate says that it uses request data
- **AND** `filter_input(INPUT_GET, 'page', FILTER_VALIDATE_INT)` counts as a number, and as the value of its `default`
  option if the code writes one
- **AND** a candidate with a function's parameter or with `$request->user()->name` does not say so

#### Scenario: What another server or a queue sends

- **WHEN** `json_decode` reads the body of an HTTP client's response or a job from Redis, and one of its fields reaches
  a query, a command, a path, an address or `new HtmlString(...)`
- **THEN** each yields the check of its operation, and so does an item of a list in it

#### Scenario: A sum of two lists

- **WHEN** a script reads `$input = $_GET + $_POST`, `$options += $_POST` or `$request->all() + $defaults`, and an item
  of the list reaches a query, a command or an `echo`
- **THEN** each yields a candidate that says it uses request data
- **AND** `echo $_GET['page'] + 1` yields none, because the sum is a number

#### Scenario: A function that undoes an escape

- **WHEN** code deletes `'/srv/files/' . urldecode(basename($_GET['file']))` or prints
  `htmlspecialchars_decode(htmlspecialchars($_GET['name']))`
- **THEN** each yields a candidate
- **AND** `basename(urldecode($_GET['file']))` yields none, because the escape comes last

#### Scenario: An escape for another place

- **WHEN** code runs `call_user_func(basename($_POST['callback']))`, `exec('ls ' . escapeshellcmd($_GET['folder']))` or
  `mail(...)` with `'-f' . escapeshellarg($_POST['from'])` as its fifth argument
- **THEN** each yields a candidate, because the escape does not fit the operation
- **AND** `include '/srv/pages/' . sanitize_key($_POST['page']) . '.php'` yields none

#### Scenario: A value for its place in a page

- **WHEN** a page prints `json_encode($_GET['name'])` in its html, between the quotes of an attribute or with
  `JSON_UNESCAPED_SLASHES` and no `JSON_HEX_TAG` in a `<script>`, or `strip_tags($_GET['name'])` between the quotes of
  an attribute, or either one in quotes inside a `<script>`
- **THEN** each yields `rawHtml`
- **AND** so does a script that only prints `json_encode($_GET['name'])`, because PHP sends it as a page
- **AND** JSON in a `<script>`, with `JSON_HEX_TAG` in the html, with `JSON_HEX_APOS` between single quotes or in a file
  that sends `application/json`, and `strip_tags` between two tags yield none

#### Scenario: A page's address as a path

- **WHEN** `include`, `parse_ini_file`, `imagecreatefromjpeg` or `DOMDocument::load` gets
  `$scheme . '://' . $_GET['host'] . '/shop.ini'`
- **THEN** the `include` yields `dynamicCode` and each other call yields `requestUrl`

#### Scenario: Code that sets up a database

- **WHEN** a migration runs `DB::statement` with a text that holds `$this->table`
- **THEN** Security receives no candidate for it

#### Scenario: Output with no escape

- **WHEN** a script prints `<?= $_GET['name'] ?>` and another builds `new HtmlString($body)`
- **THEN** each yields `rawHtml`
- **AND** `<?= htmlspecialchars($_GET['name']) ?>` and an `echo` of a value that is no request value yield none

#### Scenario: Request data that a function passes on

- **WHEN** a script prints `trim($_GET['name'])`, `$title . trim($_GET['name'])`, an item of `$_POST['notes']` in a loop
  or `strip_tags($_GET['note'], '<b>')`, or ends with `die("No page {$_GET['page']}")`
- **THEN** each statement yields one `rawHtml`
- **AND** `intval($_GET['page'])`, `strip_tags($_GET['note'])` and the result of a method such as
  `$request->input('name')` yield none

#### Scenario: A response as a page

- **WHEN** code builds `response('<b>' . $order->note . '</b>')` or Symfony's `new Response($request->input('name'))`,
  or writes such a value to the body of a PSR-7 response
- **THEN** each yields `rawHtml`
- **AND** an escaped value, a value that no visitor sent and a response with a type such as `text/csv` yield none

### Requirement: A template loop is checked through the code that renders it

Code that renders a Blade or Twig template by a literal name SHALL reference the template's file, no matter which class
or closure holds it. A relation read on a loop variable of the template SHALL yield `loopQuery` only if a selected file
passes the template rows of a known model that did not load the relation. Raw output in a template SHALL yield
`rawHtml`.

#### Scenario: A lazy relation in a Blade loop

- **GIVEN** a controller returns `view('orders.index', ['orders' => Order::latest()->limit(50)->get()])`
- **WHEN** `resources/views/orders/index.blade.php` holds `@foreach ($orders as $order)` and
  `{{ $order->customer->name }}`
- **THEN** the template's line yields `loopQuery` for the database subject
- **AND** `Order::with('customer')` in the controller clears it

#### Scenario: A Twig loop

- **WHEN** a Symfony controller renders `order/index.html.twig` with rows of an entity and the template holds
  `{% for order in orders %}` and `{{ order.customer.name }}`
- **THEN** the template's line yields `loopQuery` if `customer` is a lazy relation that the query did not fetch

#### Scenario: A template with no known rows

- **WHEN** no selected file passes the loop's variable, or passes a value with no known type
- **THEN** the template's loop yields no `loopQuery`

#### Scenario: Two controllers render one template

- **WHEN** one controller passes rows with the relation loaded and another passes rows without it
- **THEN** the template's line yields `loopQuery`

#### Scenario: Code that is no controller

- **WHEN** rows reach a template through `Route::view`, a route closure, the `render` method of a Livewire component,
  the `content` or `build` method of a mailable, Symfony's `#[Template('order/index.html.twig')]` with a returned
  array, `renderView` or the `render` method of Twig's `Environment`
- **THEN** each file references the template, and its rows count as a controller's rows do

#### Scenario: Raw output

- **WHEN** a Blade file holds `{!! $order->note !!}` and a Twig file holds `{{ order.note|raw }}`
- **THEN** each line yields `rawHtml`
- **AND** `{{ $order->note }}` yields none

### Requirement: An API resource is checked through the code that passes it rows

A class that extends Laravel's `JsonResource` SHALL take the type of its rows from the code that passes them. A
relation read or a query of the row in the resource SHALL yield `loopQuery` only if a selected file passes the resource
a list of a known model that did not load the relation. A single row is no loop. `whenLoaded` SHALL stay clear.

#### Scenario: A list of rows with a lazy relation

- **GIVEN** `OrderResource::toArray` returns `['customer' => $this->customer->name]`
- **WHEN** a controller returns `OrderResource::collection(Order::latest()->paginate(50))` or calls
  `toResourceCollection()` on the rows
- **THEN** the resource's line yields `loopQuery` for the database subject
- **AND** `Order::with('customer')` in the controller clears it

#### Scenario: A resource inside a resource

- **WHEN** a resource that receives a list writes `new CustomerResource($this->customer)`
- **THEN** the line counts as a read of `customer`
- **AND** `CustomerResource::make($this->whenLoaded('customer'))` yields none

#### Scenario: A query of the row

- **WHEN** a resource that receives a list writes `$this->items()->count()`
- **THEN** the line yields `loopQuery`, because the resource runs it for each row

#### Scenario: A single row

- **WHEN** the only code that uses a resource is `new OrderResource($order)` or `$order->toResource()`
- **THEN** a relation read in the resource yields no `loopQuery`

#### Scenario: A resource that nothing selected uses

- **WHEN** no selected file passes rows to a resource, or a file passes a value with no known type
- **THEN** a relation read through `$this` in the resource yields no `loopQuery`
- **AND** if the read holds only a part of the selected PHP files, no relation read in the resource yields one and its
  other checks still run

#### Scenario: A parent that loads relations for a page

- **WHEN** the parent class of a resource calls `$models->loadMissing($relation)` with a name that the reader cannot
  read
- **THEN** a relation read in the resource yields no `loopQuery`
- **AND** `$models->loadMissing('customer')` in the parent clears only the reads of `customer`

#### Scenario: Many files that pass rows

- **WHEN** more than eight different sets of rows reach one template or one API resource
- **THEN** the file is checked with eight of them, and the read stays inside its time limit

### Requirement: PHP package uses and Composer rows come from the source reader

For Tech Stack the source reader SHALL return each use of a class or function from outside the selection with file,
line, bound name, full name and API. A use is a call on an object or on the class, a construction, or a call of a
function with a namespace. It SHALL return the rows of `composer.json` with their lines: the package's name, its
requirements for production and development and its PHP version. PHP's own names SHALL NOT be package uses.

#### Scenario: A class from a library

- **WHEN** a file imports `GuzzleHttp\Client` and calls `request` on a property of that type
- **THEN** the result holds one use with the full name `GuzzleHttp\Client`, the bound name `Client` and the api
  `request` at that line

#### Scenario: An alias and a grouped import

- **WHEN** a file writes `use Carbon\{Carbon as Date, CarbonPeriod};` and calls `Date::now()` twice
- **THEN** the result holds exactly those two uses under the name `Date`

#### Scenario: PHP's own classes

- **WHEN** a file uses `\DateTimeImmutable`, `\PDO` and `json_encode`
- **THEN** the result holds no package use for the three

#### Scenario: Code that is no use

- **WHEN** a file extends a class of a package, names it as a type or an attribute, reads its constant, calls a method
  that a class of the project inherits from it, or calls a function with no namespace such as `collect`
- **THEN** the result holds no use for that code
- **AND** a chain of calls that starts on a package's object gives one use, its first call

#### Scenario: A Composer file

- **WHEN** `composer.json` requires `php` at `^8.3`, `ext-redis`, `laravel/framework` at `^12.0` and
  `phpunit/phpunit` at `^11.5` for development, and sets `config.platform.php`
- **THEN** the result holds each requirement with its line, its group and its constraint as written, and both PHP
  versions

#### Scenario: A Composer file that cannot be read

- **WHEN** a `composer.json` is no valid JSON
- **THEN** the result holds no row for that file and every other file is still read
- **AND** Tech Stack reports the file as one that it couldn’t parse

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read holds PHP files and their `composer.json`
- **THEN** the result holds neither package uses nor Composer rows

### Requirement: A long name cannot multiply a result

In every language a symbol SHALL leave out the name of its container if that name is longer than 128 bytes. A PHP name
longer than 512 bytes SHALL read as an empty name, and an observation SHALL end after 256 bytes. The full names that the
reader builds for a PHP file, or for the exports of a Rust file, SHALL take at most ten times the file's own bytes. The
result of a file SHALL NOT grow with the length of a name times the number of its symbols.

#### Scenario: A class with a very long name

- **WHEN** a file declares a class whose name has 80,000 bytes and a thousand methods
- **THEN** the map still lists each method, and the result is smaller than the file

#### Scenario: An import with a long prefix

- **WHEN** one `use` statement of 160,000 bytes gives thousands of names the same prefix of 480 bytes
- **THEN** the names past ten times the file's bytes read as empty, and the file lists at most 256 missing imports
- **AND** every other file of the batch keeps its symbols and its edges

### Requirement: A search of the PHP reader has one limit

A search that can visit many values, names, types or files SHALL have one limit for the whole search, or read each
value of a file once. A limit SHALL count what the search reads and not what it finds. After the limit a relation SHALL
count as loaded, a class SHALL have no file, and a host SHALL count as one that can change. The search for request data
or a column of a row SHALL read the last 256 values of a text and give no lead for the values before them.

#### Scenario: Lists inside lists

- **WHEN** the data of a template, or the relations of `with(...)`, hold lists that spread the same list again and
  again, so that a few lines stand for millions of values
- **THEN** the read ends inside the time limit of one file

#### Scenario: Aliases of aliases

- **WHEN** a class name is an alias of other aliases, and its autoload prefix names thousands of folders
- **THEN** one lookup follows at most 16 names and tries at most 64 folders

#### Scenario: An interface with thousands of classes

- **WHEN** a loop calls a method of an interface that 8,000 classes implement
- **THEN** the reader asks at most 256 of them for the method that runs

#### Scenario: Projects that require each other

- **WHEN** hundreds of `composer.json` files require each other, and each lists many autoload folders
- **THEN** the reader follows at most 8,192 requirements for one project, and keeps at most 65,536 folders and 65,536
  requirements for all of them
- **AND** the first projects of the tree keep all of theirs

#### Scenario: Thousands of closures

- **WHEN** a file writes 10,000 closures inside each other, or starts 2,000 pools that each get a closure
- **THEN** the read ends inside the time limit of one file, and the reader searches the closures of 256 pools

#### Scenario: A long text that many calls use

- **WHEN** a file joins thousands of parts in one text and passes the text to thousands of calls
- **THEN** the read ends inside the time limit of one file
- **AND** the text can change only if one of its parts can, no matter how many it has

#### Scenario: A page in one text

- **WHEN** a script joins a whole page in one text of more than 256 parts and prints it
- **THEN** a value of the request among the last 256 parts yields `rawHtml`

#### Scenario: A host of many texts

- **WHEN** an address joins more than eight fixed texts with no slash before a value that can change
- **THEN** the call yields `requestUrl`, because the value can still belong to the host

#### Scenario: A value with more choices than the reader keeps

- **WHEN** branches give a variable more than eight values and only the last one comes from the request
- **THEN** the variable still counts as a value of the request

### Requirement: The PHP grammar stays inside the build and read limits

The source reader with the PHP grammar SHALL build and pass its tests in CI's source reader job, inside the job's time
limit and the runner's disk and memory. No image build SHALL gain a step that compiles the crate. A hostile PHP,
Blade, Twig or Composer file SHALL NOT end the read of the files beside it.

#### Scenario: CI builds the binary

- **WHEN** the source reader job builds and tests the crate with the PHP grammar
- **THEN** the job ends inside its time limit
- **AND** it publishes the image of the binary alone under the crate's new tag

#### Scenario: A file made to be slow

- **WHEN** a PHP file nests arrays thousands of levels deep, chains thousands of calls or holds one very long line, and
  a `composer.json` nests objects as deep as the JSON parser accepts
- **THEN** the reader ends with no stack overflow and inside the time limit of one file
- **AND** every other file of the batch is mapped

# Design

## Context

See `proposal.md` for why. The source reader already parses TypeScript, JavaScript, Go, Python, Rust, Java and Kotlin.
PHP is a line language today: it has hashes, `require` lines and text rules, and no symbols, calls or package uses.

Four facts, measured before this change, shape the design:

| Fact | Measured value | Effect |
| --- | --- | --- |
| PHP parses at half of Java's speed | 15 to 17 MB/s on one Mac core, Java 32 MB/s | A scaled Java read has 2.5 s of its 45 s left |
| PHP builds more syntax nodes | 0.40 nodes for each byte, Java 0.25 | A walk over the tree costs 1.6 times as much |
| A scaled read holds about 80,000 files | Tech Stack uses 385 MB of 402.7 MB | A PHP file can keep a few hundred bytes of facts |
| `tree-sitter-php` 0.25.2 reads real PHP | 16 of 13,744 real files have an error | The grammar is settled |

13 of the 16 errors come from one gap: a named argument called `list:`. The error covers only the label, and no rule
looks for an argument of that name.

C# is built at the same time. PHP keeps its additions to shared lists small and separate, because C# rebases on them.

## Goals / Non-Goals

**Goals:**

- Keep every check name, result field, size limit, time limit and memory limit that exists.
- Read a PHP name the way PHP reads it, and name a call only if the reader found the declaration.
- Prefer a missed candidate to a wrong one. A static candidate is a lead that a model spends money on.

**Non-Goals:**

- No PHP inside a Blade or Twig file is parsed. Such a file is read as lines, which is enough to find its loops.
- No text of a route file, YAML file or container configuration is executed or evaluated. The reader follows a class
  name, one literal binding and the names that a view call writes.
- These stay unread: the aliases that a package adds through `extra.laravel.aliases`, `@mixin` comments, mail that a
  request sends, routes and services in Symfony's YAML, the parts that a template includes, Yii's views and the
  relations that it declares in arrays, Drupal 7's modules and the rows behind Drupal's `->entity`.
- No Tech Stack recommendation is tested against the repository. That rule covers every ecosystem.

## Decisions

### 1. The grammar reads `.php` and `.phtml`, and templates stay lines

`.php` and `.phtml` use `LANGUAGE_PHP`, which also reads HTML between blocks of PHP. So do Drupal's `.module`,
`.install`, `.theme`, `.profile`, `.engine` and `.inc`, which reach the reader only if the selection admits them.
`.blade.php` and `.twig` get line language names of their own, `blade` and `twig`.

A Blade file parses as one text node without an error, so the file name decides and not the parse result. A test
asserts that a Blade file never counts as parsed and keeps its line checks. The selection gains `.phtml` and `.twig`.

*Rejected:* `LANGUAGE_PHP_ONLY` fails on 1,700 of the same 13,744 files. A Blade grammar would be a second dependency
for the few checks that a template needs.

### 2. One walk per file, packed facts and one link step

```text
file ──parse──▶ tree ──one walk──▶ symbols, map lines, package names
                                └▶ packed facts ─┐
                                                 ├──link, one file at a time──▶ references, calls, candidates
composer.json files ──▶ autoload rules ──────────┘
```

1. The walk visits each named node once. It resolves names, lists symbols and writes what the file declares and does as
   facts. PHP skips the second walk that finds submitted jobs, because the first walk finds them.
2. The facts are packed into one run of bytes. The names of all files share one table. Java and Kotlin work this way,
   and PHP uses the same number packing and the same name table.
3. After the read, the link step indexes the declarations, then unpacks one file at a time, types its values and writes
   its references, calls and candidates. PHP files are linked first. The reader then drops their facts and links the
   Java and Kotlin files.

The first task after the grammar is a scaled measurement with symbols alone. If PHP misses 45 s there, the reader is
made cheaper before any rule is written. The line patterns that PHP no longer needs and the work that each file repeats
go first.

**Limits.** A repository's file is hostile input. Two reviews found 20 crafted inputs that took up to 81 s or 1.2 GB, or
hid a lead, and four rules came out of them:

- A search has one limit for the whole search. A limit for each step multiplies: eight aliases, four steps deep, are
  4,096 lookups. One class name follows 16 names and tries 64 folders, one call of `with` reads 256 values, and all
  Composer files together keep 65,536 autoload folders and 65,536 requirements.
- A limit counts what the search reads. A search for overriding methods that counts only the methods it finds never
  stops in 8,000 classes that have none.
- A text that the reader builds counts against the size of its file. Full names take at most ten times the file's bytes
  in PHP and in the exports of a Rust file, and joined query texts 4 MB.
- A check reads each value of a file once and keeps the result. One text of 840 KB took 44 s while each of its uses
  searched it again, and takes 0.35 s now.

Past a limit a relation counts as loaded and a class has no file, so a limit hides a Performance lead and never adds
one. A Security limit works the other way, so a crafted file cannot hide a lead. The search for a part that can change
has no limit, because it reads each value once. A text of more than 256 parts is made of shorter ones. An address whose
host is still open after eight fixed texts is a lead if any later part can change. Past eight choices a value that can
change takes the place of a written one.

The search for request data or a column of a row is the exception. It reads 256 values, the last ones of a text first,
because old scripts build a whole page in one text.

*Rejected:* a PHP front end for the Java facts. A PHP name resolves from its own file, a type comes from few declared
places, a relation is a method that is read like a property, and a row brings the relations that a query loaded. Each
would add a special case to code that C# may extend in the same week.

*Rejected:* checks in the walk with a small link, as for Rust. The most common finding, a relation read in a loop,
needs the model's file, and the query is often in a third file.

### 3. Names resolve from the file alone

The walk turns each written name into a full name: `\A\B`, `namespace\B`, a qualified name through the first part's
`use`, and a bare class name through `use` or the current namespace. A bare function or constant also falls back to the
global namespace. A class never does. Grouped `use`, `use function`, `use const`, `self`, `static` and `parent` are
covered. Aliases start again at each namespace block. Class and function names ignore letter case, constants do not.

Symbols are classes, interfaces, traits, enums, functions and methods. A range starts at the doc comment or the first
attribute and ends at the closing line. Every symbol is exported unless it is `private`.

### 4. Three rings decide which file declares a class

Every selected `composer.json` leads the stream of each batch. A class is looked for in three rings, and the first ring
with a file wins:

1. the nearest `composer.json` above the file,
2. the selected projects that it requires by name, directly or through another one, such as path repositories,
3. every other selected project.

Inside a ring the longest PSR-4 prefix comes first, with all its folders, then shorter prefixes, then PSR-0.
`autoload-dev` counts like `autoload`. A rule for a folder below `vendor/` is left out, because it says nothing about
the project's own classes. After the path rules comes an index of the classes that the files of the batch
declare. The index covers `classmap`, WordPress, Drupal and any loader that a project wrote itself.

One file resolves. Several files are each referenced, at most eight, and no call is recorded. A class below a selected
prefix with no selected file is unresolved with its reason, a missing or generated class.

A function resolves through the functions that the batch declares. The files of `autoload.files` lead the stream of
every batch, so their functions survive a split read. A class that only a `classmap` finds, and a function of a file
that is only required, end at their batch. The spec names this limit.

*Rejected:* scanning `classmap` folders for class names before the read. The scan would read every file twice.

*Rejected:* only the nearest `composer.json`. A monorepo's application would lose its own packages, and a missed caller
silently misses findings.

### 5. A required path is computed from constant parts

The parts are literals, `__DIR__`, `dirname(...)`, `plugin_dir_path(__FILE__)`, Laravel's path helpers and constants
that the batch defines with one folder. That covers `ABSPATH . WPINC . '/post.php'`. A relative literal tries the file's
folder and then the project's folder. A changing part gives no edge. A path that is not selected is not listed as
unresolved, because a leading dot marks a file as changed in every incremental read.

### 6. Facades and aliases are re-exports

A call names the file that declares the method, which can be a parent class or a trait. A call on an interface names
the interface's file, as in Java.

| Code | Recorded as |
| --- | --- |
| A facade of the application whose accessor returns `X::class`, or a text with exactly one literal binding | A call at the facade's file, which references the file of `X` |
| `class_alias(A::class, 'B')` and an entry of `aliases` in `config/app.php` | A call at the alias's file, which references the file of `A` |
| `Facades\App\X` | A call at the file of `App\X` |
| A framework's facade, and global names such as `DB` if no selected class has that name | A use of the framework's package |
| `app(X::class)`, `resolve(X::class)`, `$container->get(X::class)` | A value of type `X` |
| `[X::class, 'show']` and `'OrderController@show'` in a route | A reference and no call |

Incremental planning already walks calls through a file that re-exports. A facade's file does not declare the called
name, so the same walk treats it as a re-export.

The planner has one rule for PHP. Laravel's `routes/web.php` names every controller, and a widened Performance or
Security read follows the references of each caller. One changed controller would therefore take in the whole
application and turn the read into a full one. If only controllers or templates led the read to an unchanged file that
lists routes alone, the read follows the file's middleware and leaves its other controllers out.

### 7. A receiver needs a declared type

Types come from typed parameters, properties, return types, `new`, doc comments (`@var`, `@param`, `@return`, with
`Collection<int, Order>` and `Order[]`), loop elements and the closures of a collection. The link types an expression
as one of: an object of a class, a class name, a query of a model, rows of a model, one row, or a list of a class. A
receiver whose class sits outside the batch yields no candidate, so a split read finds nothing that a whole read does
not. The spec names the three exceptions. A type with several parts, such as `Order&Countable` or `(A&B)|null`, counts
as its first class. A property that the code fills with an unknown value keeps the type that a framework's parent class
gives it.

**The text of a query needs no type.** Plain PHP applications get their connection from another file or call a
`db_query()` of their own. A call therefore counts on any object if an argument is the text of a query and its name
holds a query word, such as `query`, `execute` or `getOne`. The word keeps out labels such as
`translate("Select a page from the list")`. The link compares the written name in any letter case. With such weak proof
only a read of a whole table counts as one with no limit, and `prepare` counts for Security alone.

### 8. Database checks follow relations by name

A row has the set of relation paths that are loaded, as dotted names such as `items.product`.

- A `loopQuery` is a query that runs in a loop over items, a model write in one, or a read of a relation that is not
  loaded. Only one candidate is listed for each relation of a loop.
- An `unboundedRead` is `all()`, or `get()` on a query with no limit and no page. `get()` on `Http`, `Cache`, a request
  or a collection has another receiver type and never counts. A text with `where id = ?` reads one row.
- Doctrine follows the same rules: `findAll`, `findBy` with no limit, `getResult` with no `setMaxResults`, a lazy
  relation read through its getter, and `flush` in a loop unless a batch condition holds it.
- Code that sets up a database gets no Performance candidate: the migrations, seeders, factories, repair steps, upgrade
  wizards and patches of every listed framework. A migration that has run cannot be changed.

**Loaded relations.** `with`, `load`, `loadMissing`, `fresh` and the model's `$with` add names. An argument that the
reader cannot read counts as "everything is loaded". `$order->items` passes the names below `items.` to its rows. Real
applications often load a relation in one method and read it in another, so the source of a row decides:

| Rows | What counts as loaded |
| --- | --- |
| Rows of a query that the link follows | What the query, the later `load` calls and the model load |
| A row or a list that only a declaration types | Each relation that the declaration's file loads anywhere |
| A row that a route finds for a controller's action or a closure | Nothing |

`setRelation('customer', …)` counts for all rows of its file, and `chaperone()` gives each child its parent. A function
that asks `relationLoaded('customer')` may read `customer`. `$order->items_count ?? …` clears its right side.
`whenLoaded`, `withCount`, `chunk`, `chunkById`, `lazy` and `lazyById` are clear. `cursor` is not, because it loads no
relation. A call of `automaticallyEagerLoadRelationships` clears the relation reads of its Composer project.
`loadMissing` in a loop is a query for each round if the rows lack one of its names.

**Loops that count.** A loop over a list that the code writes itself is no loop over data: an array of literals, a
constant, the cases of an enum. A list that code adds to is data, also as a property and through `array_push`, a
reference or a key. A loop over `array_chunk($ids, 500)` runs its code once for a batch. The condition of a `while` runs
with the code around the loop, so a search for a free number is clear.

**A query one method down.** Most PHP applications keep their queries in repositories. A call in a loop is a `loopQuery`
too if the called function runs a query in its own body. The candidate has the line of the call and names the file and
the line of the query, so the model reads both.

1. The called function counts only if it touches no cache. A query in a closure counts only if the closure runs at once,
   as one of `DB::transaction` does.
2. For a method of an interface, of an abstract class or of a class with children, at least half of the methods that can
   run have a query.
3. The rule stops at one method. The second one adds as much noise as findings.

`called_queries.rs` resolves the calls after the last file, names no language and is shared with C#. An incremental
read that changes the file with the query also selects the file with the loop.

**Other frameworks.** With lists for Laravel, Doctrine and WordPress alone, 30 applications of other frameworks gave
almost no slow query. The rule files therefore also name the query classes of CakePHP from version 2 on, CodeIgniter 3
and 4, Drupal, Hyperf, Joomla, Laminas and Zend, Magento, Moodle, Nette, Nextcloud, October and Winter, ThinkPHP, TYPO3,
Yii 1 and 2, Medoo, MongoDB and Eloquent outside Laravel. In Nextcloud's server the first version of the lists reached
2% of the lines that look like a query, and the final one reaches 90%. With every list, a full-size Performance read
of the PHP fixture takes 37.7 of its 45 seconds.

- **What a member gives.** `memberTypes` says that `$this->db` is a query builder in a class that extends `CI_Model`,
  and that `Yii::$app->db` is a connection. Each entry names the class that has the member. `static` stands for the
  object's own class, as in `Order::model()->findAll()` of Yii 1. `propertyTypes` and `functionReturnedTypes` do the
  same for a property that has one type in every class and for functions such as `db()` and `get_instance()`.
- **A class that a framework finds by a name.** CakePHP's `$this->Orders` and `fetchTable('Orders')` give the project's
  `OrdersTable`, and `ClassRegistry::init('Order')` gives the model `Order`. Magento creates `OrderFactory` itself, so
  `create()` on one gives an `Order`. In a plugin of October or Winter the parent `Model` is the framework's own model.
- **A framework that the repository holds itself.** Many CodeIgniter applications commit their framework. Its classes
  get the roles that the rule files give their names, and so does each class that extends them.
- **Reads with no limit.** `tableReadMethods` names the methods that return every row and the index of the argument that
  limits them, as in `findAll(20)`. A limit anywhere in the same function clears the read, because another object can
  hold it, as in `$query->setLimit(20)`. A method that reads one row, such as `first()`, clears only its own chain.
- **A class name in a text.** A text names a class only in its own letter case, so `$this->db->get('orders')` does not
  name the class `Orders`.

**Repositories and query builders.** In three of eight real applications nearly every query goes through
`prettus/l5-repository`, whose base class is outside the read. The rules therefore name the classes of three packages:
that one, `spatie/laravel-query-builder` and the models that Spatie's packages and Laravel bring.

- Each call on such a repository starts a new query. Its rows are those of the model that `model()` names, and
  `$this->model` is a query of it. An interface stands for the only class that implements it.
- A repository that the project writes itself often holds `protected Model $model`. A model passes a method that it does
  not declare on to a new query, so `$this->model->find($id)` is one.
- A function that declares a collection or a model as its result has run its query, even if a macro of a package ran it.

*Rejected:* counting `with(` anywhere in the function as proof for the rows of a query. A controller that loads
`customer` and reads `items` is the most common real finding, and that rule would hide it.

*Accepted gaps:* a parameter by reference of the project's own function, a property that another class changes,
`extract()`, and a list whose items are removed with `unset`. Each can hide or add a lead, and the model still reads the
code.

### 9. Templates and API resources are checked through the code that passes them rows

The link step records each call that passes rows: the template or the resource, the model, the relations that are
loaded and whether the value is a list. After every file is linked, a second pass checks what receives the rows.

| Receiver | Code that passes rows | Read that counts |
| --- | --- | --- |
| Blade template | `view`, `View::make`, `Route::view`, the `render` of a Livewire component, a mailable | A relation on the variable of `@foreach` or `@forelse` |
| Twig template | `render`, `renderView`, Twig's `Environment`, `#[Template('…')]` with a returned array | A relation on the variable of `{% for %}` |
| `JsonResource` | `X::collection($rows)`, `new X($row)`, `X::make($row)`, `toResourceCollection()`, `toResource()` | A relation read or a query through `$this` |

- A read is a `loopQuery` only if some code passes a list of a known model without that relation. A single row is no
  loop.
- Each receiving file is checked with at most eight sets of rows, so a hostile repository cannot make the pass long.
- A resource that no file passes rows to is checked once without them. If the read holds only a part of the selected PHP
  files, every relation in that resource counts as loaded, so a split read yields nothing that a whole read does not.
- A resource that builds another one, such as `new CustomerResource($this->customer)`, reads `customer` and passes its
  rows on. `whenLoaded` is clear.
- A small line reader finds the loops of a template. No PHP inside it is parsed.

*Rejected:* a text rule for `->name->` inside `@foreach`. It cannot tell a loaded relation from a lazy one.

### 10. Request, fan-out, model and worker checks use rule lists

`rules/performance/php/operations.yml` lists types, an optional chain and operations for each check, as the Rust and
Java lists do.

- `blockingRequest`: Guzzle, `Http`, Symfony's client, PSR-18, the clients of the other frameworks, `SoapClient`,
  `curl_exec`, `sleep`, and `file_get_contents` only for a text that starts with `http://` or `https://`. Queued jobs,
  queued listeners and console commands are clear. The request path ends at a queued job, so a service that only the job
  calls is clear too.
- Fan-out: `Http::pool` and `Http::batch` with no `concurrency`, Guzzle's promise functions and `Concurrency::run` over
  a list that can grow. A literal list is clear. Guzzle's `Pool` and `EachPromise` limit themselves.
- `modelCall`: openai-php, Prism, LLPhant, `laravel/ai`, Anthropic, Gemini, Bedrock, Symfony AI, Neuron and the AI
  client of WordPress 7.
- `workerQueue`: Laravel jobs, schedules, Messenger handlers, AMQP consumers and the queue workers of the other
  frameworks. YAML stays with the shared text rules.
- The control paths of model calls and workers gain `php` and `config/horizon.php`. Horizon's settings are therefore no
  lead of their own, and Worker reliability reads them beside the jobs.

**Requests with no route in the code.** A web call counts only on the path of a request, and most frameworks find a
controller by its name. A file whose own route list is empty therefore gets one from the first of these that fits:

1. a class that extends or implements a listed type, such as `Livewire\Component` or `WP_Widget`, a class whose own name
   or whose parent's name ends in `Controller`, or a class in a namespace such as `Listeners` or `Middleware`,
2. the first line outside every function that reads `$_GET`, `$_POST`, `$_REQUEST` or `$_FILES`, because the web server
   runs such a file itself.

A queued job, a command and a controller of a command line get none. In WordPress `add_action` and `add_filter` on a
page's hook, shortcodes, menu pages and meta boxes count as routes. The number of web calls that a request reaches went
from 365 to 742 on 76 real applications.

*Rejected:* counting every web call as one on a request's path. A service that only a nightly command calls keeps no
visitor waiting.

### 11. Security checks need a value that can change

`rules/security/php/operations.yml` names the check, the functions or types, the place of the argument that matters and
what makes its value unsafe: a value that can change, a command, a path, a host, a value of the request or a stored
value. `changingValues.yml` beside it names the calls whose result counts as fixed.

| Value | Why it is clear |
| --- | --- |
| A literal, a constant, `config`, `env`, `get_option` | The project writes it |
| A number, a date, a hash, a row's `id`, an enum's value | It holds no text that a request can shape |
| The argument of `%d` in `sprintf`, if the code writes the whole format | PHP prints a number there |
| A method of the read that returns a number or up to three fixed values | The link reads its body |
| `escapeshellarg`, `$wpdb->prepare`, PrestaShop's `pSQL`, a list of placeholders | The operation gets it escaped |
| In a query: a call named `escape` or `quote`, a name with `table` or `prefix` | The project's own helper or setting |
| An address or a path behind a fixed start or a configured property | The host or the folder stays the project's |
| A path that ends in a fixed file, as in `$root . '/includes/header.php'` | Only the folder can change |

- A host counts as fixed only if a slash ends it, so `'https://api.example.com' . $path` is a lead. A call that reads a
  path opens addresses too, so `include "http://$host/header.php"` is checked for its host.
- An escape clears a value for one place alone. `basename` and `sanitize_key` clear a path and never a function that the
  code calls by its name. `escapeshellcmd` clears nothing, because a visitor can still add an argument.
- A function that decodes, such as `urldecode` or `html_entity_decode`, undoes every escape inside it. So
  `unlink($folder . urldecode(basename($name)))` is a lead.
- What another server or a queue sends can change, and so can each part of it that `json_decode` returns.
- `echo`, `die`, `printf`, `extract`, `call_user_func` and the target of `move_uploaded_file` count only for a value of
  the request in the same function, because any other value would flood a report. In 81 public repositories 81,000 lines
  print a stored row, nearly all harmless. `assert` is no lead, because PHP 8 runs no text.
- A printed value keeps its origin through functions, lists, loops, defaults and the sum of two lists, as in
  `$_GET + $_POST`. A method or a new object can return anything, so it ends the search, and an `echo` of
  `$request->input('name')` is no lead.
- A property is clear if its class gives it fixed values alone. It can change if the class sets it on another object, as
  in `$copy->path = $path`, or under a name that only the running code knows. A public property can also change if any
  file gives a property of its name a value that can change. A browser can set every public property of a Livewire
  component. Only Security counts these ways, because no other check asks who can choose a value.
- The place in a page decides what an escape is worth. JSON is safe between the two tags of a `<script>`, unless it
  stands in quotes, as in `JSON.parse('…')`, or `JSON_UNESCAPED_SLASHES` lets a `</script>` through. Anywhere else it
  needs the flag for its place, `JSON_HEX_TAG` in html and `JSON_HEX_APOS` between single quotes, or a call of the file
  that sends `application/json`. `strip_tags` and `wp_kses` keep quotes, so they clear a text between two tags and never
  an attribute or a quoted text of a script. A line of Twig with `striptags|raw` is clear between two tags only.
- A name that the request brings chooses the code that runs, so `$_GET['action']()`, `$page->$action()` and
  `new $class()` count as `call_user_func`.
- A response is a page. It counts for a value of the request or a column of a row, unless its headers name a type such
  as `text/csv`. A type that the reader cannot tell counts as a page.
- Code reads most pictures, archives and XML files from a path of its own, and most clients get their address from a
  setting. These calls count only with a value of the request or a column of a row.
- A candidate with a value straight from a request says so in `hasRequestData`. The property of a request and a folder
  that the request names stay leads, no matter what their names are. `getenv` of a header or of the request's path,
  `php://input` and `filter_input` with no filter are such values too.
- A value that a check of the code allows, as in `in_array($sort, $allowed)`, stays a lead. The model reads the check.
- The condition methods of Yii, CakePHP, Nextcloud, TYPO3 and others take a text or a list of values. Such a condition
  counts only if the code builds its text: `where("name = '$name'")` is a lead, and `where($condition)` and
  `where(['name' => $name])` are none.
- `$query->expr()->eq('name', $name)` builds a text too. Doctrine, DBAL, TYPO3 and Nextcloud write the value into the
  query, so it is a lead. `literal` and the `in` of Doctrine's ORM quote each value, and CakePHP's builder binds it.
- `url($value)` and `asset($value)` return a whole address as it is, so they count as their argument.
- WordPress's `wp_safe_remote_*` functions refuse private addresses, so they are clear.
- Migrations, seeders and factories run before a release or in tests, so they give no lead.
- Raw output in a template, `{!! !!}` and `|raw`, is a text rule of its own folder, `rules/security/text`.

### 12. Quality claims nothing about unused PHP

Route texts, configuration, containers, templates, attributes and package discovery load classes that no file names.
Quality therefore lists no unused PHP file, class, function or Composer package, and no import cycle, because PHP loads
a class only when code uses it. Length, nesting, many types in one file and repeated blocks work as in other languages.
The duplicate search leaves out `use` statements, because two files that use the same classes repeat nothing.

*Rejected:* unused `private` methods alone. PHP's own tools find them, and magic calls still hide some.

### 13. The selection reads names by their neighbors

- `vendor/` and `public/build` are excluded today at any depth. Tests pin both.
- Plain patterns: `bootstrap/cache/`, `_ide_helper*.php`, `.phpstorm.meta.php` and Symfony's `.env.local.php`.
- Only beside a file that proves the framework: `storage/` beside `artisan`, `var/cache/` and `auth.json` beside
  `composer.json`. `storage` is a common package name and `auth.json` can be a translation.
- A framework that an application commits is out if the repository also holds code that the framework does not ship.
  One table covers WordPress, CodeIgniter 2 to 4, Yii 1, CakePHP 2 and Drupal. A row names a marker file such as
  `wp-load.php`, the folders that the framework ships such as `wp-admin/`, and the pattern of an application's own code.
  A framework's own repository has no such code, so it is read whole.
- Drupal: `.module`, `.install`, `.theme`, `.profile`, `.engine` and `.inc` are in only if they sit in or below a
  folder with a `*.info.yml` file. In Drupal's own repository that admits 141 of the 154 files with these endings.
- In a `.php` path a folder that starts with a capital letter is a namespace. `app/Evaluation` and `src/Build` hold
  production code. `Generated`, fixture and snapshot folders stay out, and `Test` and `Tests` stay test folders. C#
  needs the same rule, so one function holds it with a list of exceptions for each language.

In six applications of CodeIgniter, Yii 1 and CakePHP 2 the rule removes 93 Performance and 900 Security leads in the
framework's folders. The applications' own Performance leads rise from 697 to 743, because the framework's classes no
longer hide what the rule files say about them. A framework in a folder of its own choice stays in the read, and so do
the WordPress plugins of other authors that a site commits.

A neighbor rule needs the whole tree. `toInspectableFiles` computes the excluded folders once from the tree entries. A
stored path needs the path rules alone, so the shared path helpers stay pure.

### 14. Incremental reads use the edges of both maps

`php` joins `SYNTAX_LANGUAGES`, and `LATER_SYNTAX_LANGUAGE_PATH_PATTERNS` gets a pattern for `.php`, `.phtml` and
Drupal's endings that leaves out `.blade.php`. The map version stays, so a Topic with no PHP keeps its baseline. The
compact baseline stores the same calls as today.

### 15. Tech Stack joins a class to a package by autoload prefix

| Step | Rule |
| --- | --- |
| Declared packages | `require` and `require-dev` of each selected `composer.json`. `php`, `ext-*`, `lib-*` and `composer-*` are never looked up, and neither is another project of the repository unless the lock takes it from Packagist |
| Installed version | The `composer.lock` beside it, or the nearest one in a folder above. With no lock only an exact constraint gives a version, and only if the project lists no `repositories` |
| Outdated lock | A locked version that the constraint does not allow is a coverage gap |
| Package use | A call on a package's object or class, a construction, or a call of a function with a namespace. A type, an attribute, a parent class and an inherited method are none |
| Call site | The longest PSR-4 or PSR-0 prefix of all locked packages, in the nearest `composer.json` that requires the package. Two packages with one prefix leave both uses unverified. `composerAddedClasses.ts` names the classes of nine packages that add to another package's namespace, so those stay apart |
| Replaced package | If a locked package replaces the declared name, the report names that package and gives no version |
| PHP version | `config.platform.php`, then the lock's override, then the lower bound of `require.php` |

`composerVersions.ts` compares four-part versions, `-alpha`, `-beta`, `-RC` and `-p1` releases and Composer's
constraints. A length limit and a part limit keep a hostile constraint cheap. `composer.json` rows come from the crate.
`composer.lock` is parsed in TypeScript with the metadata size limit, as `Cargo.lock` is.

*Rejected:* joining by the vendor part of a name. `symfony/mailer` and `symfony/mime` share it, and a package can
declare any namespace.

### 16. Packagist is asked only for public names

The client reads `repo.packagist.org/p2/{vendor}/{package}.json` through `readRegistryDocument`, so entity tags,
retries and the size limit work as for the other registries. It undoes the minified form. The largest real document is
1.7 MB, so the limit is 6 MB.

- **Rate.** Packagist allows ten requests at once. All worker processes share one slot for each 1.2 seconds, and a
  request ends after 12 seconds, so ten requests at most are open. One Inspection looks up at most 1,000 packages, on
  crates.io too, because a longer list would make every other Inspection wait for hours.
- **Public repository.** A package is looked up only if the lock says that it came from Packagist, or if a project with
  no lock and no `repositories` requires one exact version.
- **Private repository.** A name is sent only if our own read of a public repository recorded the same package, version
  and commit. The lock's own words are no proof. The check runs right before each request.
- **Outage.** A registry that stays down ends the lookups, and the report shows the rest with a gap for each package.
- **Evidence.** `abandoned` with a package name supports a replacement. `abandoned: true` supports a deprecation with no
  named replacement. A release note counts if it names the class with its method or the full class name.
- **Shared parts.** `registryRequestPace.ts` holds the slot and the pace without Redis, and `registryPackageChanges.ts`
  holds the lookups, the public-name checks, the gaps and the replacement read. crates.io and Packagist each fill in one
  `PackageRegistry`, so the next registry adds its reader and its proof and no second copy of the rules.

### 17. The Fix Prompt gives Composer's own commands

Every command runs in the folder with the lock. Each one was tried with Composer itself on made-up packages, with its
network switched off.

| The change | What the prompt gives |
| --- | --- |
| The constraint allows the target | `composer update vendor/package --with-dependencies` |
| The constraint does not allow it | `composer require "vendor/package:^X" --with-dependencies`, or the exact version if the constraint is exact |
| A replacement | The change of each use, `composer remove --no-update` for the old package, then `composer require` for the new one |
| A module that shares the lock above it | The module's line and its new constraint, then `composer update`, because `composer require` writes to its own folder's `composer.json` |
| A development package | The same commands, with `--dev` on `composer require` and `composer remove`. `composer remove` does not find the package without it |
| A deprecation with no named replacement | The check commands alone |

A replacement can conflict with the package that it replaces, as `fakerphp/faker` does with `fzaninotto/faker`.
`composer require` then fails if the old requirement is still there, so the old one leaves `composer.json` first.

An installed package can rule a release out. `composer require` then reports a conflict, and `composer update` keeps the
old version and exits with 0. That happened to 35 of 164 upgrades of public projects, and `--with-all-dependencies`
alone solved 2 of them. One line therefore gives `composer why-not` for the release, which named the packages in the way
in all 35 cases, and says to upgrade them too. That command fails for a package that is not installed, so the line of a
replacement only says to upgrade the packages that cause the conflict.

The check command is `composer validate --no-check-publish`, because plain `composer validate` fails for an application
with no description. The project's own test command follows.

### 18. One function replaces a private address with a placeholder

The C# story built this function, and it reaches main with PHP. PHP adds one row for Composer's files, its settings and
its public hosts, and writes no masking of its own.

Only a private repository gets placeholders. Everything in a public repository is public already, so its addresses stay
as written and only a credential becomes `[hidden]`. An unknown visibility counts as private. In a private repository:

| As the file writes it | A model reads | A person reads |
| --- | --- | --- |
| `http://nexus.acme.example:8081/repository/releases` | `http://private-server-4f2a9c1b:8081/path-81d2e0aa` | The address as written |
| `https://ci:s3cret@nexus.acme.example/nuget?sig=9` | `https://[hidden]@private-server-4f2a9c1b/path-0c77d1e2?sig=[hidden]` | `https://[hidden]@nexus.acme.example/nuget?sig=[hidden]` |
| `git+https://git.acme.example/acme/kit.git#v1.2.0` | `git+https://private-server-77ab0e41/path-2f60c9d3#v1.2.0` | The address as written |
| `https://nexus.acme.example/npm/kit-1.2.0.tgz` | `https://private-server-4f2a9c1b/path-9e01b7ca/kit-1.2.0.tgz` | The address as written |
| `https://github.com/acme/kit` | `https://github.com/path-5b19f3c0` | The address as written |
| `git@git.acme.example:acme/kit.git` | `git@private-server-77ab0e41:path-2f60c9d3` | The address as written |
| `\\build01\packages` in `nuget.config` | `\\private-server-e19c07b2\path-a4410d5f` | The folder as written |
| `nexus.acme.example` with no scheme | `private-server-4f2a9c1b` | The host as written |

**The code.** Eight hexadecimal characters of an HMAC-SHA256 digest of the repository's GitHub id and the host in lower
case, or the id and the path as written, under the app's `BETTER_AUTH_SECRET`. A plain hash would not hide the name:
the id is a small number, so a word list finds the host in seconds. The placeholder depends on nothing else, so every
step and every later Inspection gives one server one placeholder, whichever files it holds. A new secret gives each
server a new placeholder, and a stored finding keeps the names of its old ones. Eight characters and not six: with 500
addresses two of them share a six-character code in 1 of 130 repositories, and an eight-character code in 1 of 34,000. A
placeholder with two real values stays a placeholder. Two spellings of one host in capital and small letters are one
value.

**What stays as written.** An address on the shared list of public hosts and an address of the machine itself, such as
`localhost`. The list is one union for every ecosystem, because npm's registry is no secret in a Cargo file. It gains
the public hosts of npm, Python, NuGet, Packagist, Drupal and WordPress and a few registries that many projects name,
such as `jitpack.io`, `repo.spring.io` and `download.pytorch.org`. A second short list holds hosts whose name is public
and whose paths are not: `github.com`, `gitlab.com`, `bitbucket.org`, `dev.azure.com`, `pkgs.dev.azure.com`,
`codeberg.org`, `packagist.com` and GitHub's package hosts. They keep the host and get a placeholder for the path.

**What never comes back.** A user name, a password and a token become `[hidden]` for models and for people. So does a
part of a path that looks like a token, because some feeds put their key in the path, and a parameter whose name or
value looks like a credential. In a private address every other parameter is hidden too, unless it pins the dependency.
The user name `git` stays, and so does a reference such as `${NEXUS_PASSWORD}`. An address that runs over several lines,
or that has an `@` after its host that no npm scope, version or git revision explains, can't be taken apart safely. It
keeps today's plain mask, `[redacted URL]`.

**What a dependency is pinned to.** A tag, a branch, a commit, a version range, a package's name and a folder stay
beside the placeholders, in a fragment, in a query and after `.git@`. So do the name of a package's file and an image's
version at the end of a path. Without them a Fix Prompt would tell a person to write `#[hidden]`.

**Which files.** The content decides where a name can't.

| Ecosystem | Files |
| --- | --- |
| npm | `package.json`, the lockfiles of npm, pnpm, Yarn and Bun, `pnpm-workspace.yaml`, `.yarnrc.yml`, `bunfig.toml` |
| Python | Every file that Tech Stack reads, `pip.conf`, `pip.ini`, `setup.cfg`, `poetry.toml`, `uv.toml` |
| Cargo | `Cargo.toml`, `Cargo.lock`, the config and credentials of a `.cargo` folder |
| Maven, Gradle, Ivy | An XML file whose root element is `project`, `settings`, `settingsSecurity`, `extensions`, `ivysettings`, `ivy-module` or `verification-metadata`, every Gradle script, version catalog and lockfile, `gradle.properties`, `local.properties` and the wrappers' properties |
| Composer | `composer.json`, `composer.lock` and any JSON file with `repositories`, `require` or a table of credentials at its root, such as `composer.local.json` or `satis.json` |
| .NET | `nuget.config` in any letter case, project, `.props` and `.targets` files, `packages.config`, `packages.lock.json`, `global.json` |

In any other `.properties` file only the settings that name a repository are read this way. A `go.mod` file stays as
written, because a Go module path is a name that the code imports.

**A host without a scheme.** It gets its placeholder in two cases. The same host is in a private address of any package
file in the snapshot, or the setting's name says that it is a server. Two groups of names say so:

| The setting's name ends in | What counts as a server |
| --- | --- |
| `host`, `domain`, `proxy`, `whitelist` | A name with a dot in any letter case, a private IP address, a name with a port, and the only value of a `host` setting |
| `registry`, `repository`, `feed`, `source`, `mirror`, `server`, `url`, `address`, `endpoint`, `image`, `nexus`, `artifactory` | A name with a dot and a port, a path or a common domain ending. A capital letter counts only before a port, and a reversed domain never |

Capital letters count because Windows names are often written so, as in `http_proxy = PROXY.ACME.LOCAL:8080`. So
`com.acme.billing` and `Acme.Billing` stay under every name of the second group. A version, a file's name and a package
such as `http-proxy: 1.18.1` stay under all of them. In a Gradle script only a quoted text counts, because a name
without quotes is code. A semicolon inside a quoted text ends no statement. Composer names the entries of a table after
hosts, as in `http-basic`, `bearer` and `gitlab-token`, so each entry's name in such a table counts as a server. A
script can write such a table too, as `composer config http-basic.host user password` and `COMPOSER_AUTH='{…}'` do. The
rest of that script is hidden.

**The view of a step.** `redactInspectionModelFiles` takes the repository's id and visibility as one required value and
always reads the whole snapshot for private hosts. A step that holds only some files therefore hides the same names as
the finder. The two caches gain the id.

**The explanation.** A request that holds a placeholder also holds one sentence, from one prompt fragment: what the
names stand for, and that the model copies them exactly. The finder adds it to its first system block, which every
subject session shares, and `sendSchemaLockedInspectionCall` adds it to the system prompt of the seven other calls. A
request with no placeholder stays byte for byte the same. The fixture repositories hold one address in all their package
files, and it is public, so no suite needs a new paid run for this decision. The recorded requests of the 27 earlier
suites are the same byte for byte.

**Cost.** Each pattern reads a character once. A test gives the function a hostile file of the largest admitted size.

**Credentials.** The settings of `nuget.config`, `.yarnrc.yml`, `bunfig.toml` and Composer's files that hold a user
name, a password, a token or an API key are masked for every kind, as those of Cargo and Maven are today.

*Rejected:* a running number, because each step sees other files and number 1 would mean two servers. *Rejected:* one
list of names for each Topic, because it would keep every private address for as long as the Topic exists.

### 19. Templates count as screens

The one frontend rule in `inspectionScopes.ts` gains `.blade.php`, `.twig` and `.phtml` by their endings. A `.php` file
counts only if it prints HTML between its PHP or uses a library that draws screens, such as Livewire or Filament. An
API with no screen gets no frontend grade.

Some files are in every project and prove no screen. They count only beside other frontend code, as settings do today:
mail templates in `emails/` and `mail/`, error pages in `errors/` or in a file named `error…`, and the frontend files of
a new Laravel project. One shared path rule names mail templates and error pages for C# and PHP. The files of a new
Laravel project are `resources/css/app.css`, `resources/js/bootstrap.js`, a `resources/js/app.js` that draws nothing, a
`vite.config.*` with Laravel's plugin and a `welcome.blade.php` that still links to `laracasts.com`.

### 20. A line that starts with `#[` is code

Three places in TypeScript read a leading `#` as a comment: `isSubjectEvidence`, `quotedStringsAndComments` and
`isActionableLine`. Each learns that `#[` opens an attribute. Without it a finding on `#[AsMessageHandler]` would be
refused. The `commentLine` pattern of the text rules stays as it is, because they look for release instructions alone in
a PHP file and no attribute holds one.

### 21. The fixture is a marketplace of recipes

`recipe-marketplace` is a small Laravel application with an incremental pair that changes a class behind a facade. It
holds one API resource that loads a relation for each row and one that uses `whenLoaded`. One planted loop runs its
query one method down. Its Security and Quality candidates are checked without a model. `tech-stack-php.json` holds the
package decisions. Both suites run first in a `php-release` plan, and their labels stay out of the release gate's
totals.

A lazy relation has two ends: the loop that reads it and the query that leaves it out. The fix is at the query, so a
model can report either place. A label therefore lists the other symbols of its issue, and one report there counts as
the label's own. No other fixture has such a label, so no other score changes.

### 22. A prompt takes the strongest 100 leads

A subject's prompt has room for 100 candidates. One large PHP application gives the database subject several hundred,
and the reader's order would fill the prompt with the first folders. If a subject has more than 100, the ones that a
route reaches come first, then `loopQuery`, then the first one of each file before its second. Up to 100 the order stays
as it is, so no recorded model request of another language changes. The rule holds for every language.

A Security subject follows the same idea. The first 100 leads of one large application were all raw HTML from 36 files,
with none of its 80 query leads. Above 100 the leads with request data come first, then the first one of each file, and
the checks take turns.

### 23. PHP and C# share code, and PHP reaches main first

C# is built at the same time in its own worktree. Each story copies a shared file unchanged and never merges the other
one. PHP reaches main first, so this change holds what C# built for both: the placeholders of decisions 18 and 24, a
release check that leaves early and a faster allocator. C# drops its copies when it rebases.

- **A release check that leaves early.** The one text rule that runs on every file first looks for a deployment word in
  the whole file. Almost no source file has one.
- **A faster allocator for the parser.** The parser takes its memory from mimalloc in place of the system's allocator.
  The binary sets it once, before it parses anything. The result stays the same.
- **Shared crate files.** `name_table.rs`, `packed_numbers.rs`, `type_ref.rs`, `linked_checks.rs` and
  `called_queries.rs` at the crate root name no language.

*Rejected:* a memory pool that gives the parser one block of 1 MB for each file. mimalloc gives as much, and nobody has
to prove how long a block lives.

### 24. A finding keeps the real values of its placeholders

The stored text keeps the placeholder, because titles, ranking, comparison, rechecks, field notes, the chat and the
podcast send it to a model again. If a place is forgotten, a person sees a placeholder and no model sees a name.

`inspection_findings` gains one nullable column, `private_server_placeholders`. It is encrypted JSON from a placeholder
to its real value, and it is in the list of `encryptedColumns.ts`. Each step that writes a finding's text keeps the
names of the placeholders in that text, so a report that an outage cut short has them too. The comparison adds them to
the stored ones, because an update can leave an earlier title or guidance in place. A finding with none, and every
finding of a public repository, stores null. The snapshot is deleted after 90 days, and the column is what lets a person
read the finding after that.

One function, `restoreServerNames(text, serverNames)`, gives the values back in one pass, in any letter case. An unknown
placeholder stays. The api cuts a title, a mechanism or a fix at a word if a real name made it longer than the released
contract allows.

| Where | A person reads |
| --- | --- |
| Report on web and mobile, every Fix Prompt format, MCP tools, full email, the film's fix sketch | The real address |
| Field notes | The real address, from the placeholders of the Topic's findings. "Your private package server" for a placeholder that no finding holds, such as one from the architecture |
| Restricted email, share card, public badge and every other read that hides a finding's code | "your private package server" |
| Podcast script, podcast chat, Topic chat and suggested replies | "your private package server" |
| A finding from before this change | Today's plain mask |

The phrase replaces the placeholder before the podcast's and the chat's model reads the text, because a placeholder
reads badly aloud. Those requests hold no placeholder and need no explanation. A film's diagram shows the same phrase,
because the script names its parts. The code lines of a film come from the pinned file. For a package file they keep the
real address and hide its credentials, for every kind and visibility. No image or video model gets a picture of an
inspection's code.

## Risks / Trade-offs

- [PHP doubles the parse time, and Java leaves 2.5 s] → Measure first with symbols alone. Keep one walk. Make the
  reader cheaper for every language if PHP does not fit. The size limit stays.
- [Facts of 80,000 files pass the 17 MB of memory that is left] → Pack the facts, share the names and free each file's
  facts as soon as the file is linked. Measure the memory with the first facts.
- [PHP is dynamic, and a wrong type makes a wrong lead] → No type means no candidate. Every rule has clear controls in
  its tests beside its planted case.
- [The model loads a relation in a place that the reader does not see] → The finder still reads the code. The candidate
  is a lead and not a finding.
- [The rule for a committed framework leaves out code that an application changed in it] → The report counts the files
  that it leaves out. A changed framework is rare, and its files would crowd out the application's own code.
- [A capital-letter folder with generated code is now read] → Generated, fixture and snapshot names stay out in every
  letter case.
- [C# changes the same lists and requirements] → Additions stay small. C# rebases on PHP, takes the next version numbers
  and rebuilds each changed requirement from the text on main.
- [A model names a server that the placeholders miss] → One test runs every step that calls a model and fails on a
  private host. It lists the files that call a model, so a new caller fails the test until it is added.
- [Paid evals pass the limit] → PHP suites run first. A stopped run is reported as stopped, with the unrun suites and
  their estimates.

## Migration Plan

1. The one migration adds the nullable, encrypted column `private_server_placeholders` to `inspection_findings`. No
   stored finding is rewritten. The file rule versions and the reader's rule version rise, as for each language.
2. After the deploy the first read of a Topic with PHP source is one full read with the reason `baseline`. A Topic with
   no PHP source keeps its baseline.
3. An Inspection that started before the deploy finishes under the rules that it pinned.
4. A rollback restores the old image. A baseline that the new reader wrote names `php` in its languages, and the old
   reader ignores a language that it does not know. The new column stays and holds nothing that the old image reads. A
   finding whose text holds a placeholder shows the placeholder until the new image is back.

# Spec Delta

## MODIFIED Requirements

### Requirement: Languages have full or read-only support

TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin, PHP, C#, Vue, Svelte and Ruby SHALL have full support. The map
SHALL include named symbols with kinds and line ranges, resolved imports and calls. Syntax rules SHALL apply alongside
shared checks. Other inspectable languages SHALL retain read-only support with their existing declarations, imports and
signals.

#### Scenario: A mixed repository

- **WHEN** a selection holds a TypeScript API, a Go service, a Python worker, a Rust crate and a Scala script
- **THEN** TypeScript, Go, Python and Rust get ranged symbols and resolved imports
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A file with a syntax error

- **WHEN** a TypeScript file has an unclosed brace
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Verify an async method

- **WHEN** two Python classes declare `load` and a finding names `Cart.load`
- **THEN** verification uses the named class and the method’s range from its leading comments and decorators through the
  last body line
- **AND** nested functions retain their own names, containers and ranges

#### Scenario: A Java service beside a Kotlin worker

- **WHEN** a selection holds a Java service, a Kotlin worker, a Kotlin script and a Scala script
- **THEN** the Java files, the Kotlin files and the Kotlin script are parsed as syntax, with ranged symbols and resolved
  imports
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Java or Kotlin file with a syntax error

- **WHEN** a Java file has an unclosed brace and a Kotlin file has an unfinished expression
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

#### Scenario: A PHP application beside a Ruby script

- **WHEN** a selection holds a Laravel application and a Ruby script
- **THEN** the PHP files and the Ruby script get ranged symbols, resolved imports and calls

#### Scenario: A PHP file with a syntax error

- **WHEN** one PHP file has an unclosed brace and another passes a named argument called `list:`, which PHP accepts and
  the grammar does not
- **THEN** both files are still mapped and checked
- **AND** the call that holds the `list:` argument keeps its class, its method and its line

#### Scenario: A C# service beside a Razor page

- **WHEN** a selection holds a C# API, an F# library and a `.cshtml` page
- **THEN** the C# files are parsed as syntax, with ranged symbols and resolved imports
- **AND** the F# library and the Razor page are read as text with shared checks alone

#### Scenario: A C# file with a syntax error

- **WHEN** a C# file has an unclosed brace, or splits an expression with `#if`
- **THEN** the file is still mapped and checked
- **AND** it does not count as a failed file

#### Scenario: Single-file components beside ordinary modules

- **WHEN** one selection contains `Card.vue`, `List.svelte`, `store.svelte.ts`, `state.svelte.js` and `notes.scala`
- **THEN** the first two get Vue and Svelte syntax support, including their templates
- **AND** the next two use the ordinary TypeScript and JavaScript readers and Scala keeps its line checks

#### Scenario: A Rails application beside a Scala script

- **WHEN** a selection holds a Rails application and a Scala script
- **THEN** the Ruby files get ranged symbols, resolved imports and calls
- **AND** Scala keeps its earlier map entries and shared checks

#### Scenario: A Ruby file with a syntax error

- **WHEN** one Ruby file has a method with no `end` and another ends a method body with `render json:`, which Ruby
  accepts and the grammar does not
- **THEN** both files are still mapped and checked
- **AND** neither counts as a failed file

### Requirement: Static checks are rules with a recorded version

Each static check SHALL be a rule for one language and inspection kind, or a text rule for every file, under the
check name it had before the source reader. The rules SHALL have one version, and each read SHALL record it with the
evidence policy.

#### Scenario: A rule changes without a new version

- **WHEN** a rule file changes and the rules version does not
- **THEN** the crate's tests fail

#### Scenario: The rules version changes

- **WHEN** the rules version changes while the commit and module paths stay the same
- **THEN** a confirmation signed under the earlier version is refused before spend
- **AND** a running Inspection continues under its pinned policy

#### Scenario: A check on a file without a grammar

- **WHEN** a Scala file runs a query inside a loop
- **THEN** the `loopQuery` text rule supplies a candidate with the file's path and line

### Requirement: The source reader stops at its time and memory limits

The source reader SHALL stop itself at 90% of the reader child's limits of 90 seconds and 768 MiB of resident memory,
so that it stops before the reader child does. The reader that started it SHALL tell a time limit, a memory limit and a
crash apart. It SHALL read no more result text than the read's output budget: the larger of 16 MiB and four times the
selection's text, never more than 345,000,000 bytes. Every batch of one read shares the budget.

#### Scenario: The time limit

- **WHEN** a read passes its time limit
- **THEN** the source reader exits and the caller records a time limit

#### Scenario: The memory limit

- **WHEN** the source reader's resident memory passes its limit
- **THEN** the source reader exits and the caller records a memory limit

#### Scenario: A crash

- **WHEN** the source reader ends on a signal
- **THEN** the caller records a killed reader

#### Scenario: A result larger than its budget

- **WHEN** the source reader's output passes what remains of the read's output budget
- **THEN** the caller stops reading it and records a limit

#### Scenario: A batch split after it passed the budget

- **WHEN** a batch passes what remains of the output budget and is split
- **THEN** its halves start from what remained before it, because only a batch that reads in full counts against the
  budget

#### Scenario: Many short files

- **WHEN** a selection of 20,000,000 bytes holds short Ruby files whose result text is longer than their source
- **THEN** the read has a budget of 80,000,000 bytes
- **AND** a selection of 300,000,000 bytes has a budget of 345,000,000 bytes

### Requirement: Files read as lines stay in scope

A file of a language that the source reader reads as lines SHALL have an entry in the map and SHALL never count as
unread. Carl SHALL read it, and the rules that apply to every language SHALL run on it.

#### Scenario: A mixed TypeScript, Go and Rust repository

- **WHEN** a selection holds TypeScript, Go and Rust files beside Scala and Swift files
- **THEN** the Scala and Swift files are mapped with their language, hash, size and line count
- **AND** no file is unread and no reader gap is recorded
- **AND** a rule for every language that matches a Scala file gives a candidate for it

## ADDED Requirements

### Requirement: The same files give the same result

The result of a read SHALL depend only on the selected files, the inspection kind and the rules. The order in which the
files arrive and the number of reading threads SHALL change nothing.

#### Scenario: Another order

- **WHEN** the same files reach the reader in two orders, each with the build files first
- **THEN** both results are the same, apart from the measured memory

#### Scenario: A chain of methods

- **WHEN** `where` gets the result of a method, and three more methods of the file pass that text on
- **THEN** the call yields `rawQuery` if the last one builds the text from a value that can change
- **AND** it yields none if the last one returns a written text

#### Scenario: Two methods that return one value

- **WHEN** a controller has `account_name = mapping.name` and `account_class = mapping.to`, `mapping` returns
  `request.env["account.mapping"]`, and an action calls `send(:"current_#{account_name}")` and
  `send(:"current_#{account_class}")`
- **THEN** both calls yield `dynamicCode`

#### Scenario: More variables than a template gets

- **WHEN** an action sets 300 instance variables, and its template reads all of them
- **THEN** one thread and several threads give the template the same variables

### Requirement: The text of a query can grow in a branch

A PHP or Ruby text SHALL stay the text of its query if the code adds to it in a branch or after one. A limit or a
condition in one branch SHALL count for the whole text.

#### Scenario: A PHP query

- **WHEN** a method starts `$sql = 'SELECT * FROM orders'`, adds `" WHERE city = '$city'"` in an `if`, adds
  `' ORDER BY id'` after it and calls `$connection->query($sql)`
- **THEN** the call yields `rawQuery`, and `loopQuery` inside a loop
- **AND** it yields no `unboundedRead`

#### Scenario: A Ruby query

- **WHEN** a method starts `sql = +"SELECT * FROM rentals"`, adds `" WHERE shop = '#{name}'"` with `<<` in an `if` and
  calls `connection.execute(sql)`
- **THEN** the call yields `rawQuery`

### Requirement: Ruby files are parsed and Ruby templates are read as code

The reader SHALL parse `.rb`, `.rake`, `.gemspec`, `.ru`, `.jbuilder`, `.rabl`, `.arb`, `.builder` and `.prawn` files,
`Gemfile`, `Rakefile` and `Capfile` as Ruby. It SHALL read the Ruby code of `.erb`, `.haml` and `.slim`
templates at its own lines. A template SHALL get references, calls and checks, SHALL get no symbols, SHALL NOT count as
parsed and SHALL keep its line checks.

#### Scenario: A loop over several tags

- **WHEN** `rentals/index.html.erb` opens `<% @rentals.each do |rental| %>` on line 4, prints `<%= rental.customer.name
  %>` on line 6 and closes the loop with `<% end %>` on line 8
- **THEN** the read of `customer` is code of that loop, at line 6

#### Scenario: Endings that other tools use too

- **WHEN** a repository holds the translations `lib/l10n/app_en.arb`, the Russian page `public/index.html.ru` and a
  `Dockerfile.builder`
- **THEN** none of them is read as Ruby

#### Scenario: Haml and Slim

- **WHEN** a Haml template holds `- @rentals.each do |rental|` with `%td= rental.customer.name` below it, and a Slim
  template holds the same loop with `td = rental.customer.name`
- **THEN** each read of `customer` is code of its loop, at its own line

#### Scenario: Tags that hold no code

- **WHEN** a template holds `<%# rental.customer %>`, `<%% rental.customer %>` and a tag with only a Ruby comment
- **THEN** none of them gives a call, a reference or a candidate

#### Scenario: The template of a generator

- **WHEN** `lib/generators/report/templates/report.rb` holds `class <%= class_name %>Report`
- **THEN** the file is read as lines, with no symbols and no calls

#### Scenario: A block that a method passes on

- **WHEN** a helper calls `form_with model: rental, **options, &` with nothing after the `&`
- **THEN** the whole file keeps its symbols and calls

#### Scenario: A long heredoc word

- **WHEN** a file opens a heredoc whose word has 300 letters
- **THEN** the read finishes, and every other file of the read keeps its result

### Requirement: Ruby symbols have kinds and ranges

For Ruby the map SHALL list classes, modules and methods. Each SHALL have its name, kind, containing symbol and lines,
from its first leading comment line through its `end`. A method that a class body declares through `define_method`, and
a class that a constant takes from `Struct.new`, `Data.define` or `Class.new`, SHALL count too. A symbol SHALL be
exported unless it is private or protected.

#### Scenario: A method below its comment

- **WHEN** `RentalsController#index` spans lines 12 to 20 below comments on lines 9 to 11
- **THEN** the map lists `index` as a method of `RentalsController` from line 9 to line 20

#### Scenario: Nested modules

- **WHEN** a file writes `module Billing`, `class Invoice` inside it and `class Admin::ReportsController` below both
- **THEN** `Billing` is a module, `Invoice` is a class whose container is `Billing`, and the third is the class
  `Admin::ReportsController`

#### Scenario: Class methods

- **WHEN** a class declares `def self.open_rentals` and `class << self` with `def late_rentals`
- **THEN** both are methods of the class

#### Scenario: Private methods

- **WHEN** a class declares `total`, then writes `private` and declares `rate`, and a second class writes
  `private def rate` and `private :discount`
- **THEN** only `total` is exported

#### Scenario: A class from a call

- **WHEN** a file writes `Price = Struct.new(:cents, :currency) do` with `def to_s` in the block
- **THEN** the map lists `Price` as a class and `to_s` as its method, each with its lines

### Requirement: Ruby constants resolve as Ruby resolves them

A constant SHALL resolve in the lexical scopes from the innermost to the outermost, then in the ancestors of the
innermost class, then at the top level. `class A::B` SHALL open one scope, and a leading `::` SHALL start at the top
level. Names SHALL match in their exact letter case. A constant that two files can hold, with no rule to prefer one,
SHALL give no call.

#### Scenario: The innermost scope decides

- **WHEN** `module Billing` holds `class Report` with `Invoice.new`, and the files declare `Billing::Invoice` and
  `Invoice`
- **THEN** the name is `Billing::Invoice`
- **AND** `::Invoice.new` in the same place is the top-level class

#### Scenario: One scope for a compact name

- **WHEN** a file writes `class Billing::Report` with `Invoice.new`, and only `Billing::Invoice` exists
- **THEN** the name does not resolve, as in Ruby

#### Scenario: A constant of a parent class

- **WHEN** `RentalJob` extends `ApplicationJob`, which declares the class `Retry`, and `RentalJob` writes `Retry.new`
- **THEN** the name is `ApplicationJob::Retry`

#### Scenario: A gem's class

- **WHEN** code writes `Faraday.new` and no selected file holds a constant `Faraday`
- **THEN** the map records no unresolved import, and a Tech Stack read lists a gem use

### Requirement: An autoloaded constant is an import of its file

A constant that the selection declares SHALL count as an import of the file that declares it. A constant with no
declaration in the read SHALL resolve by Zeitwerk's rule: a file's path below an autoload folder names its constant. A
file that the read holds with other constants SHALL NOT resolve by its path. The folders SHALL be each folder below
`app/`, each `concerns` folder, `lib` and those that the configuration adds, also in engines and packs. The file's own
project SHALL decide first.

#### Scenario: A path names a constant

- **WHEN** a file uses `Billing::InvoiceTotals`, and the selection holds `app/services/billing/invoice_totals.rb`
- **THEN** the file references that file, also if the two files are read in separate batches

#### Scenario: A file that declares another constant

- **WHEN** `app/jobs/regular/send_digest.rb` declares only `Jobs::SendDigest`, and code of the same read uses
  `Regular::SendDigest`
- **THEN** the constant leads to no file
- **AND** a file of that path that declares no constant, or that another batch holds, is still the constant's file

#### Scenario: An acronym

- **WHEN** `config/initializers/inflections.rb` declares the acronym `API`, and code uses `API::HTMLReport`
- **THEN** the constant resolves to `app/services/api/html_report.rb`
- **AND** so it does if a gem's loader maps the file name `html_report` to `HTMLReport`

#### Scenario: Concerns and collapsed folders

- **WHEN** a model includes `Payable`, and the selection holds `app/models/concerns/payable.rb`
- **THEN** the constant resolves to that file
- **AND** a folder that `collapse` names adds no part to a constant

#### Scenario: A folder with a namespace

- **WHEN** a loader calls `push_dir("app/api", namespace: Api)`
- **THEN** `Api::Rentals` resolves to `app/api/rentals.rb`

#### Scenario: Engines and packs

- **GIVEN** `engines/billing` and `packs/fleet` each hold `app/models/invoice.rb`
- **WHEN** a file of `packs/fleet` uses `Invoice`
- **THEN** the constant resolves to the file in `packs/fleet`

#### Scenario: A folder without a file

- **WHEN** code uses `Reports::Daily`, and `app/services/reports/daily.rb` exists with no `reports.rb`
- **THEN** `Reports` is a module of the project and gives no unresolved import

#### Scenario: A constant that nothing holds

- **WHEN** a file uses `Billing::Refund`, the project holds the module `Billing`, and no file declares or names `Refund`
- **THEN** the import is recorded as unresolved

### Requirement: A Ruby class can have several parts

Two files that open one class or module SHALL be parts of one type. Its methods, relations and mixins SHALL come from
every part. A call SHALL name the file of the part that declares the method. A reference to the class alone SHALL name
the file whose path names the class, or else the part with a parent class.

#### Scenario: A class that a second file opens again

- **GIVEN** `app/models/rental.rb` declares `Rental`, and `lib/extensions/rental.rb` opens it again with `late?`
- **WHEN** a controller calls `Rental.find(id).late?`
- **THEN** the call names `late?` with the path of `lib/extensions/rental.rb`
- **AND** the controller references both files

#### Scenario: A namespace in every file

- **WHEN** 40 files of a gem each open `module Fleet`, and one of them declares `Fleet.configure`
- **THEN** a call of `Fleet.configure` names that file, and `Fleet` alone references no other file

### Requirement: Ruby require paths link files

The reader SHALL resolve `require_relative` from the file's own folder, `require`, `load` and `autoload` through the
`lib` folder of the project and of the gems that the repository holds, and a loop that requires each file of a folder.
Paths SHALL be literals, or built from `__dir__`, `__FILE__`, `File.join`, `File.expand_path` or `Rails.root`. A path
that can change, or that names no selected file, SHALL give no edge and no unresolved import.

#### Scenario: Relative and library paths

- **WHEN** `lib/fleet.rb` writes `require_relative "fleet/price"`, `require "fleet/totals"` and
  `autoload :Report, "fleet/report"`
- **THEN** it references `lib/fleet/price.rb`, `lib/fleet/totals.rb` and `lib/fleet/report.rb`

#### Scenario: A folder of files

- **WHEN** a script writes `Dir[File.join(__dir__, "tasks", "*.rb")].each { |path| require path }`
- **THEN** the script references each selected Ruby file directly in `tasks`

#### Scenario: A folder that counts as a project of its own

- **WHEN** `lib/travis/services/` holds `app/`, and `lib/travis/services.rb` requires `travis/services/find_job`
- **THEN** it references `lib/travis/services/find_job.rb`, although the folder counts as a project inside the first one

#### Scenario: A path that can change

- **WHEN** a file writes `require plugin_path`
- **THEN** the map records no reference and no unresolved import for it

### Requirement: A split read keeps Ruby's edges

If the files of a selection are read in separate batches, a constant SHALL still resolve by its path. A split read SHALL
yield no candidate that a whole read does not, unless a file outside the batch holds the only proof that a value is
known, loads relations by itself or changes how a template escapes its output.

#### Scenario: A class in another batch

- **GIVEN** `rentals_controller.rb` uses `RentalTotals`, and `app/services/rental_totals.rb` is in another batch
- **WHEN** only `rental_totals.rb` changes at the next commit
- **THEN** the map of the split read lets the incremental read select `rentals_controller.rb`

#### Scenario: Links that end at their batch

- **WHEN** a class is found only by its declaration, a relation's model is outside the batch, or the code that renders a
  template is
- **THEN** the split read records no call and no candidate that depends on it
- **AND** a whole read of the same snapshot records them

### Requirement: A Ruby call names a declaration that the reader found

The map SHALL record a Ruby call only if the reader found the declaration of the called name in the resolved class, in a
module that it mixes in or in a parent class. A call on `self` or with no receiver SHALL follow the same rule. The
calling file SHALL reference the file of the declaration. `Rental.new` SHALL name `Rental`.

#### Scenario: A service

- **WHEN** a controller calls `RentalTotals.new(rental).total` on line 31, and `rental_totals.rb` declares `total`
- **THEN** the controller's entry references `rental_totals.rb` and lists `RentalTotals` and `total` with their lines
- **AND** the entry of `rental_totals.rb` lists the controller as a caller

#### Scenario: A method of a concern

- **WHEN** `rental.mark_paid` is called, and only the module `Payable`, which `Rental` includes, declares `mark_paid`
- **THEN** the call names `mark_paid` with the path of the module's file

#### Scenario: A helper in a template

- **WHEN** a template calls `rental_price(rental)`, and `app/helpers/rentals_helper.rb` declares `rental_price`
- **THEN** the template's entry lists the call with the path of the helper

#### Scenario: A method that Rails makes

- **WHEN** code calls `Rental.find_by_number("R-1")` or `rental.customer_id`
- **THEN** the map records neither call
- **AND** the file still references the file that declares `Rental`

#### Scenario: Modules that include each other

- **WHEN** a controller includes a module, 20 modules behind it include each other, and the controller calls `super` and
  a method that only its parent class declares
- **THEN** both calls name the file of the parent class

### Requirement: Mixins, delegation and aliases are re-exports

A file that mixes a module in through `include`, `extend` or `prepend` SHALL reference the module's file. A call through
`delegate`, `def_delegator`, `def_delegators`, `alias_method` or `alias` SHALL name the method with the path of the file
that writes it, and that file SHALL reference the class behind it. A constant that takes another class SHALL count as an
alias of that class.

#### Scenario: A delegated method

- **GIVEN** `rental.rb` declares `belongs_to :customer` and `delegate :email, to: :customer`
- **WHEN** a mailer calls `rental.email`
- **THEN** the call names `email` with the path of `rental.rb`
- **AND** the entry of `rental.rb` references the file that declares `Customer`

#### Scenario: A delegated method with a prefix

- **WHEN** `rental.rb` writes `delegate :email, to: :customer, prefix: true` and `delegate :phone, to: :shop, prefix:
  :pickup`
- **THEN** calls of `customer_email` and `pickup_phone` on a rental name those methods with the path of `rental.rb`
- **AND** a method that only `delegate_missing_to` passes on gives no call

#### Scenario: Forwardable

- **WHEN** a class extends `Forwardable`, writes `def_delegators :@totals, :net, :gross` and assigns
  `@totals = RentalTotals.new(rental)`
- **THEN** a call of `net` on it names `net` with the path of that class, whose entry references `RentalTotals`

#### Scenario: Methods that a concern adds to a class

- **WHEN** the concern `Searchable` declares `class_methods do` with `def search`, `Rental` includes it and code calls
  `Rental.search("red")`
- **THEN** the call names `search` with the path of the concern

#### Scenario: A constant that takes a class

- **WHEN** a file writes `LegacyTotals = RentalTotals`, and code calls `LegacyTotals.new(rental)`
- **THEN** the call names the path of that file, and its entry references the file of `RentalTotals`

### Requirement: Ruby code can name a method by its symbol

A symbol or a text that Ruby or Rails uses as a method's name SHALL reference the method that the reader finds in the
same class: a filter or a callback, `validate`, `rescue_from` with `with:`, `helper_method`, `send`, `public_send`,
`try`, `method` and `&:name`. It SHALL give a call only if a method of another selected file is named.

#### Scenario: A filter of a parent controller

- **WHEN** `RentalsController` writes `before_action :require_staff`, and `ApplicationController` declares
  `require_staff`
- **THEN** its entry lists the call `require_staff` with the path of `application_controller.rb`

#### Scenario: A method for each element

- **WHEN** code writes `rentals.map(&:total)`, and `rentals` holds rows of `Rental`, which declares `total`
- **THEN** the map lists the call `total`, and a query in the body of `total` counts as one for each row

### Requirement: Code that hides its target gets no edge

A call whose target is known only at run time SHALL give no edge and no candidate about the target. Its file SHALL stay
in scope with every other result, such as `dynamicCode` for a name from the request. That holds for `method_missing`,
`send` with a name that can change, `define_method` in a loop over names, `const_get` and `constantize` with a value, a
class body from `eval` and a refinement.

#### Scenario: A method from a loop

- **WHEN** a class writes `STATES.each { |state| define_method("#{state}?") { status == state } }`, and code calls
  `rental.open?`
- **THEN** the map records no call for `open?`
- **AND** both files keep their other symbols, references, calls and candidates

### Requirement: A Ruby value takes its class from proof

The reader SHALL give a Ruby value a class only from a relation, a scope, a query, `new`, a constant, a block's source,
a method's returned value, an instance variable of the same class, a YARD or Sorbet type or a rule file. A parameter
SHALL take the class that selected code passes. A name alone SHALL prove nothing.

#### Scenario: Rows of a query

- **WHEN** code writes `rentals = Rental.where(status: "open").order(:due_on)` and `rentals.each do |rental|`
- **THEN** `rental` is a row of `Rental`

#### Scenario: The class of a relation

- **WHEN** `Rental` declares `belongs_to :customer`, `has_many :bikes, through: :rental_items` and
  `belongs_to :agent, class_name: "User"`
- **THEN** `rental.customer` is a row of `Customer`, `rental.bikes` holds rows of `Bike` and `rental.agent` is a row of
  `User`
- **AND** a relation inside `with_options class_name: "User" do` or with `source_type: "User"` holds rows of `User`

#### Scenario: A relation of a class in a namespace

- **WHEN** `Billing::Invoice` declares `has_many :lines`, and the selection declares `Billing::Invoice::Line`,
  `Billing::Line` and `Line`
- **THEN** the relation holds rows of the first of the three
- **AND** without that class it holds rows of the second, and without both rows of the third

#### Scenario: The word for one row

- **WHEN** a class declares `has_many` with `categories`, `boxes`, `statuses`, `people` or `news`
- **THEN** the relation holds rows of `Category`, `Box`, `Status`, `Person` or `News`

#### Scenario: A method that returns rows

- **WHEN** `Rental.open_rentals` is a scope or a class method that returns `where(status: "open").includes(:customer)`
- **THEN** a loop over it holds rows of `Rental` with `customer` loaded

#### Scenario: The signed-in user

- **WHEN** a controller calls `current_user`, and `ApplicationController` declares it with
  `@current_user ||= User.find_by(id: session[:user_id])`
- **THEN** the value is a row of `User`
- **AND** so it is with no declaration if `User` calls `devise`, and `current_admin` is a row of `Admin` if that model
  does
- **AND** a declaration that shows no class, such as `def current_user = context[:current_user]`, returns a row of
  `User` too, and `@current_account` is a row of `Account`, as long as the project declares the model

#### Scenario: The user of the current request

- **WHEN** `Current` extends `ActiveSupport::CurrentAttributes` with `attribute :session` and
  `delegate :user, to: :session`, and a concern assigns `Current.session = Session.find_by(id: cookies.signed[:id])`
- **THEN** `Current.user` is the row that the relation `user` of `Session` gives

#### Scenario: A parameter

- **WHEN** a private method takes `rental`, and its only caller passes a row of `Rental`
- **THEN** the parameter is a row of `Rental`
- **AND** a parameter that no selected code calls with a known value has no class

#### Scenario: Type comments

- **WHEN** a method has the comment `@param rentals [Array<Rental>]` or the signature
  `sig { params(rentals: T::Array[Rental]).void }`
- **THEN** a block variable over `rentals` is a row of `Rental`

#### Scenario: A name with no proof

- **WHEN** a helper reads `order.customer.name`, and nothing says what `order` is
- **THEN** the reader supplies no candidate and records no call for it

### Requirement: Ruby checks use existing names

The reader SHALL supply Ruby candidates with their existing check names, subjects, paths and lines, each from a proven
class, a function of Ruby or the text of a query, and never from a method name alone. It SHALL distinguish code from
texts, comments and HTML. A candidate alone SHALL NOT establish a finding. The map SHALL list the lines that register a
route, run a query or leave one to other code.

#### Scenario: A line that looks like a route or a query

- **WHEN** files hold `get "/rentals", to: "rentals#index"` in `config/routes.rb`, `cache.get("rentals")`,
  `params.fetch(:page)`, `Rental.find(id)` and `client.get("/rates")`
- **THEN** the map lists the first line as a route and `Rental.find(id)` as a query
- **AND** it lists no other line as either

#### Scenario: A query that a template runs

- **WHEN** an action sets `@rentals = Rental.late.limit(20)` and `@bikes = @rental.bikes`, and the model has
  `scope :late, -> { where(late: true) }`
- **THEN** the map lists the first line as a query of the controller
- **AND** it lists neither the relation nor the line of the scope

#### Scenario: Routes of Rails

- **WHEN** `config/routes.rb` declares `resources :rentals, only: [:index]` inside `namespace :admin`, and
  `config/routes/api.rb` declares `get "rates", to: "rates#show"`
- **THEN** each line is a route
- **AND** the first file references `app/controllers/admin/rentals_controller.rb` and the second
  `app/controllers/rates_controller.rb`

#### Scenario: Routes of other frameworks

- **WHEN** a Sinatra class or script writes `get "/rentals" do`, a Grape API writes `get :rentals do`, a Roda app writes
  `r.on "rentals" do` and Hanami's `config/routes.rb` writes `get "/rentals", to: "rentals.index"`
- **THEN** the map lists each line as a route

#### Scenario: Code that handles a request with no route beside it

- **WHEN** a selection holds a Rails controller, an ActionCable channel, a Hanami action, a Rack middleware with
  `def call(env)` and a service
- **THEN** the map lists the line of each class but the service as a route
- **AND** a file that registers a route itself lists only the routes that it registers

#### Scenario: Model calls

- **WHEN** code calls ruby-openai, OpenAI's or Anthropic's own SDK, RubyLLM, langchainrb, gemini-ai, the Bedrock
  runtime, Raix or OmniAI through a client, a chat or an assistant of that library
- **THEN** the reader supplies `modelCall` at each call that sends a request
- **AND** a method of the same name on another class supplies none

#### Scenario: Workers and schedules

- **WHEN** a class extends `ApplicationJob` or includes `Sidekiq::Job`, a file schedules work for whenever, Clockwork or
  sidekiq-cron, or a class consumes messages of Karafka, Sneakers or Shoryuken
- **THEN** the reader supplies `workerQueue` at that declaration or call
- **AND** the map lists the line under `jobs` for every inspection kind

#### Scenario: Code about deployments

- **WHEN** `app/models/deployment.rb` writes `has_many :deployments`, and `config/deploy.rb` writes
  `before "deploy", "deploy:check"`
- **THEN** the reader supplies `release` for the second line alone

#### Scenario: Quality structure

- **WHEN** a Ruby method runs past the length limit and another reaches the nesting limit
- **THEN** Quality reports `functionStructure` for each

#### Scenario: Text rules on a parsed file

- **WHEN** a Ruby file is parsed
- **THEN** its text rule candidates are the `release` matches alone

### Requirement: Ruby database checks read relations and limits

The reader SHALL supply `loopQuery` for a query, a write or a lazy relation that is read inside a loop or a block that
runs for each element, and `unboundedRead` for a read of rows with no limit. A relation SHALL run its query only where
code reads its rows. Migrations and seeds SHALL get neither check. The reader SHALL know ActiveRecord, Sequel, Mongoid,
ROM and the clients of PostgreSQL, MySQL, SQLite and Redis.

#### Scenario: A lazy relation

- **WHEN** a loop over rows of `Rental` reads `rental.customer.name`, and nothing loaded `customer`
- **THEN** the database subject receives `loopQuery` at the line of the read
- **AND** `rentals.map(&:customer)` and `rentals.each { it.customer }` give the same result
- **AND** `rental.customer_id` gives none

#### Scenario: A list that nothing reads

- **WHEN** a loop writes `rental.bikes.where(electric: true)` or `rental.bikes.build` and reads no row of either
- **THEN** neither yields a candidate
- **AND** `rental.bikes.each`, `rental.bikes.size` and `rental.bikes.map(&:name)` each yield `loopQuery`

#### Scenario: Reads with no limit

- **WHEN** code reads the rows of `Rental.all`, `Rental.where(status: "open").order(:due_on)`, `Rental.dataset.all` of
  Sequel or `Rental.where(status: "open")` of Mongoid through `each`, `map`, `to_a` or `render json:`
- **THEN** each read yields `unboundedRead` at the line that builds the query
- **AND** none does with `limit`, `first`, `take`, a page of Kaminari, will_paginate or Pagy, a condition such as
  `where(id: ids)`, or `find_each`, `in_batches` and `find_in_batches`

#### Scenario: A query that an action leaves to its template

- **WHEN** an action writes `@rentals = Rental.order(:due_on)`
- **THEN** the line yields `unboundedRead`
- **AND** it yields none if the action writes `@rentals = @rentals.page(params[:page])` after it

#### Scenario: Writes in a loop

- **WHEN** a loop calls `rental.save!`, `rental.update(late: true)`, `Invoice.create!(rental: rental)`,
  `rental.bikes.create(…)` or `rental.destroy`
- **THEN** each yields `loopQuery`
- **AND** `Invoice.insert_all(rows)` after the loop yields none

#### Scenario: The text of a query

- **WHEN** a loop calls `connection.execute("SELECT * FROM rates WHERE id = 1")` or `@db.query(sql)` with such a text on
  an object of no known class
- **THEN** each yields `loopQuery`, because the text proves the query

#### Scenario: The same method on another object

- **WHEN** a loop calls `cache.find(key)`, `list.count`, `hash.select { … }` or `File.exists?(path)`
- **THEN** none of them yields a candidate

#### Scenario: Migrations, seeds and one-time scripts

- **WHEN** a migration, `db/seeds.rb`, a file below `db/data` or a factory reads or writes rows in a loop
- **THEN** the reader supplies no Performance candidate for it

### Requirement: A lead says if loading ahead cannot help

A query that runs for each row even after `includes` SHALL yield `loopQuery` whether or not the relation is loaded, and
its observation SHALL say so. Those are `count`, `sum` with a column, `average`, `minimum`, `maximum`, `exists?`,
`find`, `find_by` and `reload` on a relation, and `where`, `order`, `limit` or `select` with a read after them.

#### Scenario: A count of a loaded relation

- **WHEN** a loop over `Rental.includes(:bikes).limit(20)` prints `rental.bikes.count` and
  `rental.bikes.where(electric: true).first`
- **THEN** each yields `loopQuery` with an observation that says that `includes` does not change it

#### Scenario: Calls that use the loaded rows

- **WHEN** the same loop calls `rental.bikes.size`, `any?`, `first`, `map(&:name)`, `pluck(:name)`, `sum(&:cents)` and
  `select(&:electric?)`
- **THEN** none of them yields a candidate

#### Scenario: A counter cache

- **WHEN** `Bike` declares `belongs_to :rental, counter_cache: true`, and a loop with no `includes` calls
  `rental.bikes.size`
- **THEN** the call yields none
- **AND** `rental.bikes.count` in its place yields `loopQuery`

### Requirement: Ruby rows know which relations are loaded

The reader SHALL follow the loaded relations of Ruby rows from the query to each use. `includes`, `preload`,
`eager_load`, a scope with one of them, `with_attached_…`, `with_rich_text_…` and a `Preloader` SHALL load relations.
`joins` SHALL load none. An array that Ruby makes of a relation SHALL load it. Rows with a type comment alone SHALL
bring what their file loads. If the reader cannot read which relations a call loads, all SHALL count as loaded.

#### Scenario: Nested relations

- **WHEN** rows come from `Rental.includes(:customer, bikes: :brand)`
- **THEN** reads of `rental.customer`, `rental.bikes` and the `brand` of each bike yield no `loopQuery`
- **AND** a read of `bike.category` in the inner loop yields one

#### Scenario: A relation with a scope of its own

- **WHEN** `Shop` declares `has_many :late_rentals, -> { includes(:customer).limit(5) }`, and code loops over
  `shop.late_rentals` and reads `rental.customer`
- **THEN** the read yields no `loopQuery`, and the relation counts as limited

#### Scenario: Calls that load nothing

- **WHEN** a loop over `Rental.joins(:shop)` reads `rental.shop`, and a loop over `Rental.includes(:bikes)` reads
  `rental.brands`, a relation through `bikes`
- **THEN** each read yields `loopQuery`

#### Scenario: Arrays that Ruby makes of relations

- **WHEN** a loop over `Rental.limit(20)` runs `all += rental.bikes`, and another method returns
  `Rental.limit(20).flat_map(&:bikes)`
- **THEN** each of the two lines yields `loopQuery`
- **AND** a loop that counts `late + open`, the sum of two queries, yields none, because the sum is an array

#### Scenario: A parent that Rails knows

- **WHEN** code loops over `rental.bikes` and reads `bike.rental`, and `Bike` declares `belongs_to :rental`
- **THEN** the read yields none
- **AND** a loop over `shop.rentals` that reads `rental.shop` yields none if a concern of `Shop` declares the relation
- **AND** it yields one if the relation has `through`, or if the relation or a `with_options` block around it has
  `inverse_of: :customer`

#### Scenario: The callers of a documented parameter

- **WHEN** a method with the comment `@param rentals [Array<Rental>]` reads `rental.customer` in a loop, and its only
  caller passes `Rental.includes(:customer).limit(20)`
- **THEN** the read yields no `loopQuery`
- **AND** it yields one if the caller passes `Rental.limit(20)`, or if no selected code passes a known row

#### Scenario: Relations that load by themselves

- **WHEN** the project uses the gem `goldiloader`, or the rows come from a query with `strict_loading`
- **THEN** a read of a relation yields no `loopQuery`

#### Scenario: Code that asks before it reads

- **WHEN** a method calls `rental.association(:customer).loaded?` or `rental.bikes.loaded?` and reads that relation in a
  loop
- **THEN** the read yields no `loopQuery`

### Requirement: A Ruby loop counts only if it repeats over data

A loop over a list that the code writes itself SHALL give no `loopQuery`, because the list does not grow with the data.
A list that code adds to SHALL count as data. A loop over batches SHALL give none for one query of each batch, and a
block that runs once SHALL be no loop.

#### Scenario: A list in the code

- **WHEN** a loop with a query runs over `%w[open late]`, a constant that holds a list, `5.times`, `(1..12)` or
  `Rental.statuses`
- **THEN** the query yields no `loopQuery`

#### Scenario: A list that code fills

- **WHEN** code writes `numbers = []`, adds `numbers << row.number` in one loop and runs a query for each of them in
  another
- **THEN** the query yields `loopQuery`

#### Scenario: Batches

- **WHEN** code writes `ids.each_slice(500) { |part| Rental.where(id: part).load }` or
  `Rental.in_batches { |part| part.update_all(late: true) }`
- **THEN** neither yields `loopQuery`
- **AND** a query for each row in the block of `find_each` yields one

#### Scenario: Blocks that run once

- **WHEN** code runs a query in the block of `transaction`, `tap`, `then`, `synchronize` or `File.open`
- **THEN** the query yields none
- **AND** a query in the block of `Rails.cache.fetch` or of a template's `cache` yields none in a loop either

### Requirement: A Ruby loop counts a query one method down

A call in a loop over data SHALL yield `loopQuery` if the called method of the repository runs a query in its own body.
The candidate SHALL have the line of the call and SHALL name the path and the line of the query. If several methods can
run, at least half of them SHALL hold a query. A query two methods down SHALL NOT count.

#### Scenario: A method of the row

- **WHEN** a loop over rows of `Rental` calls `rental.total`, and `total` returns `bikes.sum(:cents)`
- **THEN** the call yields `loopQuery` at its line, with the path and the line of the query
- **AND** so it does if `total` keeps the sum in `@total ||=`, because each row is another object

#### Scenario: A method that keeps its result

- **WHEN** a loop calls `current_rates`, and the method of the same object holds `@current_rates ||= Rate.all.to_a`
- **THEN** the call yields none

#### Scenario: A relation that the caller loaded

- **WHEN** `Rental#bike_names` returns `bikes.map(&:name)`, and a loop over `Rental.includes(:bikes)` calls it
- **THEN** the call yields none
- **AND** it yields `loopQuery` if the rows come from `Rental.limit(20)`

#### Scenario: A row that a service holds

- **WHEN** a loop calls `RentalLabel.new(rental).call`, and `call` prints `rental.number` through `attr_reader :rental`
- **THEN** the call yields none
- **AND** it yields `loopQuery` if the method prints `rental.customer.name`

#### Scenario: A block that runs after the commit

- **WHEN** a loop over data calls `Rental.after_commit { Rental.find_by(number: number) }`
- **THEN** the query yields `loopQuery`, because Rails runs the block once for each element inside the request

### Requirement: A Ruby template is checked through the code that renders it

A template SHALL get the instance variables of the action that renders it, with those that its filters set, and the
values that `render` passes. An action with no `render` SHALL render the template of its own path. A partial with a
collection SHALL run once for each element. A template that no selected code renders SHALL get no candidate from a
value.

#### Scenario: A lazy relation in a page

- **WHEN** `RentalsController#index` writes `@rentals = Rental.limit(20)`, and `rentals/index.html.erb` loops over
  `@rentals` and prints `rental.customer.name`
- **THEN** the line of the template yields `loopQuery`
- **AND** it yields none if the action writes `Rental.includes(:customer).limit(20)`

#### Scenario: A partial for each row

- **WHEN** a page writes `render @rentals`, `render partial: "rental", collection: @rentals` or
  `render "rental", rental: rental` in a loop, and `_rental.html.erb` prints `rental.customer.name`
- **THEN** the line of the partial yields `loopQuery` unless each rendering code loaded `customer`

#### Scenario: Two actions render one template

- **WHEN** two actions render one template, and only one of them loaded `customer`
- **THEN** the read yields one `loopQuery` whose observation names the action that did not

#### Scenario: A template of a parent controller

- **WHEN** `Admin::RentalsController` extends `ApplicationController`, its `index` has no template of its own but
  `application/index.html.erb` exists, and it writes `render "flash"` with only `application/_flash.html.erb` there
- **THEN** both files are the templates of that controller's code

#### Scenario: Rows that a controller with a namespace renders

- **WHEN** a page of `Admin::RentalsController` writes `render @rentals`, and the selection holds
  `admin/rentals/_rental.html.erb` and `rentals/_rental.html.erb`
- **THEN** the first of the two gets the rows

#### Scenario: One action with several templates

- **WHEN** `index.html.erb`, `index.turbo_stream.erb`, `index.json.jbuilder` and `index.html+phone.erb` stand beside
  each other
- **THEN** each of them gets the instance variables of `index`

#### Scenario: Components

- **WHEN** a page renders `RentalRowComponent.with_collection(@rentals)`, the component writes
  `with_collection_parameter :rental` and keeps `@rental = rental`, and its template prints `@rental.customer.name`
- **THEN** the line of the component's template yields `loopQuery` unless `customer` is loaded
- **AND** a component without that line gets each row as `rental_row`, the name that its class gives it

#### Scenario: A variable with no known rows

- **WHEN** a partial reads `order.customer`, and no selected code renders it
- **THEN** the partial yields no candidate

### Requirement: A serializer is checked through the code that gives it rows

A serializer's methods and blocks SHALL run once for each row that selected code gives it. That holds for
ActiveModel::Serializers, Blueprinter, Alba, jsonapi-serializer, Grape entities, jbuilder partials and GraphQL types. A
serializer inside another SHALL get the relation's rows. A dataloader or a batch loader SHALL clear its reads.

#### Scenario: A list of rows with a lazy relation

- **WHEN** an action writes `render json: RentalBlueprint.render(Rental.limit(20))`, and the blueprint declares
  `field(:customer_name) { |rental| rental.customer.name }`
- **THEN** the line of the field yields `loopQuery`
- **AND** it yields none after `Rental.includes(:customer)`

#### Scenario: A serializer that Rails finds by a name

- **WHEN** an action writes `render json: @rentals` with rows of `Rental`, and the project declares `RentalSerializer`
  with `has_many :bikes`
- **THEN** `has_many :bikes` yields `loopQuery` unless `bikes` is loaded

#### Scenario: A GraphQL field

- **WHEN** a query type's method `rentals` returns `Rental.limit(20)` for a field of the type `[Types::RentalType]`, and
  `RentalType#customer` returns `object.customer`
- **THEN** that line yields `loopQuery`
- **AND** it yields none if the method uses `dataloader` or a `BatchLoader`

#### Scenario: A single row

- **WHEN** code gives a serializer one row from `Rental.find(params[:id])`
- **THEN** a read of `rental.customer` in the serializer yields none

### Requirement: Ruby request and fan-out checks read real limits

The reader SHALL supply `blockingRequest` for a web request, a remote read or a sleep that runs in request code, and
`unboundedRead` under Concurrency and jobs for concurrent work over input with no limit. A job, a rake task, a schedule,
a migration and a seed SHALL NOT be request code. Only a real limit SHALL clear a fan-out.

#### Scenario: A web request in a controller

- **WHEN** an action calls `Net::HTTP.get(uri)`, `Faraday.get(url)`, `HTTParty.post(url)`, `RestClient.get(url)`,
  `Typhoeus.get(url)`, `Excon.get(url)`, `HTTP.get(url)`, `HTTPX.get(url)`, `URI.open(url)` or `sleep 2`
- **THEN** each yields `blockingRequest`
- **AND** the same call in a class that extends `ApplicationJob` or includes `Sidekiq::Job` yields none

#### Scenario: A client in an instance variable

- **WHEN** a service writes `@connection = Faraday.new(url: RATES_URL)` in `initialize` and `@connection.get("/today")`
  in a method that a controller calls
- **THEN** the call of `get` yields `blockingRequest`

#### Scenario: A service behind a job

- **WHEN** a controller calls `ImportJob.perform_later`, and only the job calls a service that sends a web request
- **THEN** the finding pass gets no `blockingRequest` for the service
- **AND** it gets one if the controller calls the service itself, or runs the job with `perform_now`

#### Scenario: Mail

- **WHEN** an action calls `RentalMailer.receipt(rental).deliver_now` and another calls `deliver_later`
- **THEN** only the first yields `blockingRequest`

#### Scenario: Work with no limit

- **WHEN** code writes `urls.map { |url| Thread.new { fetch(url) } }.each(&:join)`, or starts one
  `Concurrent::Promises.future` or one async task for each element
- **THEN** the start yields `unboundedRead` under Concurrency and jobs
- **AND** `Parallel.map(urls, in_threads: 5)`, a thread pool of a set size, an `Async::Semaphore`, `each_slice(5)`
  around the threads and a list that the code writes itself yield none

### Requirement: Ruby Security checks need a value that can change

The reader SHALL supply the existing Security checks for Ruby operations whose operand can change. A literal, a
constant, a setting, a number, a value escaped for that operation and a result that the read shows to be known SHALL
stay clear. A migration, a seed and a factory SHALL yield no Security candidate. An observation SHALL name the operation
and never show an argument.

#### Scenario: A query built from a value

- **WHEN** code calls `Rental.where("number = '#{number}'")`, `Rental.joins("JOIN #{table}")`,
  `Rental.sum(params[:column])`, `Rental.find_by_sql("… #{number}")`, `connection.execute(sql + number)`,
  `Rental.find_or_create_by("number = '#{number}'")` or `Rental.order(Arel.sql(params[:sort]))`
- **THEN** each yields `rawQuery`
- **AND** `where(number: number)`, `where("number = ?", number)`, `where("#{table_name}.id = ?", id)`,
  `exists?(params[:id])`, `find(params[:id])` and `connection.quote(number)` in the text yield none

#### Scenario: A sort order

- **WHEN** code calls `Rental.order(params[:sort])` or `Rental.pluck(params[:column])`
- **THEN** each yields `rawQuery` only if a requirement of the project names a Rails release before 6.1

#### Scenario: A half escape

- **WHEN** code calls `where("number LIKE '%#{sanitize_sql_like(query)}%'")`, `where("cents = %s", value)`,
  `where(sanitize_sql("number = '#{number}'"))`, `where("cents = #{connection.quote_string(cents)}")` or
  `where("number = '#{Regexp.escape(number)}'")`
- **THEN** each yields `rawQuery`, because none of these calls makes the value safe
- **AND** `where(sanitize_sql(["number = ?", number]))` and `where("number = '#{connection.quote_string(number)}'")`
  yield none

#### Scenario: Columns that the request lists

- **WHEN** code calls `Rental.select(params[:fields].split(","))`, `Rental.group(*params[:columns])`,
  `Rental.joins(*params[:tables])` or `Rental.where(*params[:filter])`
- **THEN** each yields `rawQuery`
- **AND** `Rental.select(params[:fields] & %w[number note])` and `"TRUNCATE #{table}"` for a name from
  `connection.tables` yield none

#### Scenario: A method that binds one of its arguments

- **WHEN** `Rental.like(column, value)` returns `sanitize_sql_array(["#{column} LIKE ?", "%#{value}%"])`
- **THEN** `Rental.where(Rental.like(params[:column], "open"))` yields `rawQuery`
- **AND** `Rental.where(Rental.like("number", params[:query]))` yields none

#### Scenario: A list that grows

- **WHEN** a method starts `parts = ["id"]`, calls `parts.push(params[:sort])` and passes `Arel.sql(parts.join(", "))`
  to `order`, or adds `"--title=#{name}"` to the words of a command and calls `system(words.join(" "))`
- **THEN** the first yields `rawQuery` and the second `shellCommand`
- **AND** `system(*words)` yields none, and neither does `where(parts)` if the first item is `"number = ?"`

#### Scenario: A value that a condition checks

- **WHEN** an action goes on only if `%w[number note].include?(params[:sort])` holds, or only if
  `params[:sort].match?(/\A[a-z_]+\z/)` does, and puts the value into a query, a command, a path or a page
- **THEN** none of them yields a candidate
- **AND** `params[:sort].constantize` after the pattern yields `dynamicCode`, and none after the list
- **AND** each of them counts as open after `/^[a-z]+$/`, after `/\A[\w ]+\z/`, after `unless` with `return if open?` in
  it, and once the code adds `<< params[:order]` to the checked text

#### Scenario: A request value that a controller keeps

- **WHEN** a `before_action` runs `@type = params[:type]`, in the controller or in its parent, and an action calls
  `@type.constantize`
- **THEN** the call yields `dynamicCode` with the request's mark
- **AND** it yields none if a `before_action` ends the request unless `%w[Rental Shop].include?(@type)` holds, or if the
  value is `params[:type].presence_in(%w[Rental Shop])`

#### Scenario: A column with the name of a key

- **WHEN** a page prints `raw @site.tracking_id`, and no relation, class or method is named `tracking`
- **THEN** the line yields `rawHtml`
- **AND** `raw @site.shop_id` yields none if a model has `belongs_to :shop`
- **AND** `raw typed_total` yields one if only the comment `# @return [Integer]` says that the method returns a number

#### Scenario: Shell commands

- **WHEN** code calls `system("convert #{name}")`, `` `convert #{name}` ``, `Open3.capture2("convert #{name}")`,
  `IO.popen("convert #{name}")` or `open(params[:name])`
- **THEN** each yields `shellCommand`
- **AND** `system("convert", name)`, `IO.popen(["convert", name])` and a value from `Shellwords.escape` yield none

#### Scenario: Code and objects

- **WHEN** code calls `eval(text)`, `instance_eval(text)`, `ERB.new(text).result`, `render inline: text`,
  `Marshal.load(data)`, `YAML.unsafe_load(data)` or `JSON.load(data)` with a value that can change
- **THEN** each yields `dynamicCode`
- **AND** `YAML.safe_load(data)`, `JSON.parse(data)` and `instance_eval { … }` yield none
- **AND** `YAML.load(data)` yields one only if the Gemfile or a gemspec names a Ruby release before 3.1

#### Scenario: Code that the request names

- **WHEN** code calls `params[:type].constantize`, `Object.const_get(params[:type])`, `rental.send(params[:event])` or
  `rental.public_send(params[:event])`
- **THEN** each yields `dynamicCode`
- **AND** none does if the name comes from a hash or a list that the code writes itself, or from a value that no request
  reaches

#### Scenario: Files

- **WHEN** code calls `File.read("exports/#{params[:name]}")`, `send_file params[:path]`, `render file: params[:page]`,
  `Rails.root.join(params[:name]).delete`, `Rails.root.join("exports", params[:name])` with a read after it or
  `File.write` with an upload's `original_filename`
- **THEN** each yields `fileSystemPath`
- **AND** so does `File.read(path)` after `log(path)` if a part of `path` after its folder can change
- **AND** `File.basename(params[:name])` in the path, the upload's own `path` and a folder from a setting yield none

#### Scenario: A folder from another place

- **WHEN** code calls `send_file upload_folder.join(params[:name])` with a folder from a method, a setting or a constant
  of another file, `send_file Pathname.new("/srv/exports") / params[:name]` or `Pathname.new(params[:path]).read`
- **THEN** each yields `fileSystemPath`
- **AND** `upload_folder.join("terms.pdf")` and `params[:names].join(", ")` yield none

#### Scenario: Addresses

- **WHEN** code calls `Net::HTTP.get(URI(params[:url]))`, `Faraday.get(params[:url])` or `URI.open(params[:url])`
- **THEN** each yields `requestUrl`
- **AND** a known host with a value in its query yields none
- **AND** `"https://api.example.com?name=#{name}"`, an address from a method that writes its host, and
  `"#{BASE_ADDRESS}#{path}"` in a method whose callers write paths such as `"/rentals/1"` yield none
- **AND** `"https://api.example.com#{params[:path]}"` yields one, because the value can go on with the host

#### Scenario: Output with no escape

- **WHEN** a Rails page prints `raw rental.note`, `rental.note.html_safe`, `<%== rental.note %>`, `!= rental.note` in
  Haml or `== rental.note` in Slim, or an action calls `render html: "<b>#{note}</b>".html_safe`
- **THEN** each yields `rawHtml`
- **AND** `<%= rental.note %>`, `sanitize(rental.note)`, `raw rental.to_json`, `"<b>".html_safe + rental.note`, a
  `.text.erb` template and a call of a helper that builds its HTML from `tag` or `content_tag` yield none

### Requirement: The framework decides which output is HTML

The reader SHALL read a template's output by the rules of the project's framework. In Rails, Hanami and Phlex an output
SHALL count as escaped unless the code says otherwise. In Sinatra and Roda it SHALL count as HTML unless the app turns
escaping on, and a text that a route returns SHALL count as a page. In a project with both kinds, the folder and the
name of the template SHALL decide.

#### Scenario: A Sinatra page

- **WHEN** a Sinatra route calls `erb :rental` after `@note = params[:note]`, and `views/rental.erb` prints
  `<%= @note %>` and `<%== @note %>`
- **THEN** only the first yields `rawHtml`
- **AND** with `set :erb, escape_html: true` only the second does

#### Scenario: The text of a route

- **WHEN** a Sinatra route returns `"<h1>#{params[:name]}</h1>"`, or a Roda block does
- **THEN** the line yields `rawHtml`
- **AND** `Rack::Utils.escape_html(params[:name])` in the text or `content_type :json` before it clears the line

#### Scenario: A template of no known framework

- **WHEN** no selected code renders `views/rental.erb`, and the project's Gemfile names `sinatra` and no `rails`
- **THEN** the template is read by Sinatra's rule

#### Scenario: A project with both frameworks

- **WHEN** a Gemfile names `rails` and `sinatra`, and `views/rental.erb` and `app/views/rentals/show.html.erb` both
  print `<%= @note %>`
- **THEN** only the first yields `rawHtml`

### Requirement: Ruby gem uses and Gemfile rows come from the source reader

For Tech Stack the reader SHALL list each use of a name that a listed public gem declares and no selected file does: a
constant, a `require` path and a method that a class body, a routes file, a configuration or a template calls with no
receiver. Each use SHALL name all gems that declare the name. A name of Ruby's core SHALL never count as a use. It SHALL
list the dependencies of each `Gemfile`, `gems.rb` and gemspec with requirements, groups, sources and lines, and SHALL
run none of them.

#### Scenario: A constant and a macro

- **WHEN** a model calls `has_paper_trail` on line 3 and `Money.new(cents)` on line 9, and no selected file declares
  either
- **THEN** the reader lists both uses with their lines and the gems `paper_trail` and `money`
- **AND** `Struct.new` and a name that no listed gem declares are no uses

#### Scenario: A library that Ruby ships

- **WHEN** a file calls `JSON.parse`
- **THEN** the reader lists a use of the gem `json`, and Tech Stack counts it only for a project that lists that gem

#### Scenario: A name that several gems declare

- **WHEN** a file calls `Paperclip::Attachment.new`, which `paperclip` and its fork `kt-paperclip` declare
- **THEN** the use names both gems, and the project's lock decides

#### Scenario: A helper in a template

- **WHEN** a template calls `local_time(@rental.starts_at)`, and no selected file declares the method
- **THEN** the reader lists a use of the gem `local_time`
- **AND** such uses are the first ones left out if a file has more uses than the reader keeps

#### Scenario: A constant of the project

- **WHEN** the project declares `Money` itself
- **THEN** `Money.new(cents)` is no use

#### Scenario: A Gemfile

- **WHEN** a Gemfile holds `gem "rails", "~> 8.0", ">= 8.0.2"`, a `group :development, :test do` block, a
  `source "https://gems.acme.example" do` block, `gem "fleet", path: "engines/fleet"`, `gemspec` and
  `%w[rspec-core rspec-mocks].each { |name| gem name }`
- **THEN** each gem has a row with its requirements, its groups, its kind of source and its line

#### Scenario: A Gemfile with conditions

- **WHEN** a Gemfile puts a gem below `if ENV["EDGE"]` and reads another Gemfile with `eval_gemfile "gemfiles/tools.rb"`
- **THEN** the gem has a row that says it is conditional
- **AND** the rows of `gemfiles/tools.rb` belong to the first Gemfile if that file is selected

#### Scenario: Declarations that cannot be read

- **WHEN** a Gemfile calls `gem` with a name that can change
- **THEN** the other rows stay, and the manifest says that it holds declarations that the reader could not read

#### Scenario: Performance, Security and Code Quality

- **WHEN** a Performance, Security or Code Quality read meets a Gemfile
- **THEN** its result holds no manifest row and no gem use

### Requirement: Each search of the Ruby reader has a limit

Each search over scopes, parents, mixins, aliases, values and blocks SHALL stop at a limit and keep what it found. A
file with more operations or values than the reader keeps SHALL be reported as unread. A result SHALL hold each long name
once. A value with more choices than the reader keeps SHALL count as unknown.

#### Scenario: Mixins in a circle

- **WHEN** 5,000 modules include each other, and a class that includes one of them calls a method that none declares
- **THEN** the read ends with no call for it, inside the time that a file of that size takes

#### Scenario: One class in thousands of files

- **WHEN** 20,000 files open the same module, and each calls a method of it
- **THEN** the read stays inside its time and memory limits

#### Scenario: Blocks inside blocks

- **WHEN** a file nests 10,000 blocks, or one hash holds 200,000 pairs
- **THEN** the read ends inside its time and memory limits, and every other file of the read keeps its results

#### Scenario: More operations than a file can keep

- **WHEN** a file or a template has more than 32,768 operations, or its lists have more than 262,144 values together
- **THEN** the read reports it as unread

#### Scenario: Thousands of variables and templates

- **WHEN** an action sets 4,000 instance variables and renders 1,000 templates
- **THEN** each template gets the first 64 of them in the order of their names, and at most 256 together with those that
  the filters set
- **AND** the read ends inside its time and memory limits

#### Scenario: Files that loops load

- **WHEN** a file loads the 4,200 files of a folder in 200 loops with 60 folder patterns each
- **THEN** the reader follows 4,096 files from it, and the file keeps its other results

#### Scenario: One long list for several enums

- **WHEN** a model gives one list of 100 words to three enums
- **THEN** the first 256 values get their methods, and the later ones get none
- **AND** a small model whose enums have long values keeps its parent class

#### Scenario: Hundreds of large Gemfiles

- **WHEN** 40 folders each hold a Gemfile with 4,000 gems, and each gem has eight requirements
- **THEN** the manifests that fit into 32 MB keep their gems
- **AND** each manifest past that limit is one coverage gap

### Requirement: The Ruby grammar stays inside the build and read limits

CI SHALL build the binary with the Ruby grammar on its standard runner, with no new Dockerfile step. The grammar SHALL
be pinned to one commit. A read of Ruby at the size limit SHALL stay inside the time and memory limits that hold for
every language.

#### Scenario: CI builds the binary

- **WHEN** CI's `source-reader` job builds the crate with the Ruby grammar
- **THEN** the image is published as before, and both service images copy the binary from it

#### Scenario: A file made to be slow

- **WHEN** a selected file holds 5 MB of nested texts, heredocs or operators
- **THEN** the read reports that file as unread if it passes the parse limit, and the other files keep their results

# Design

## Context

See `proposal.md` for why. The source reader already parses TypeScript, JavaScript, Go, Python, Rust, Java, Kotlin, PHP,
C#, Vue and Svelte. Ruby is a line language today: it has hashes, `require` lines and text rules, and no symbols, calls
or gem uses.

These facts were measured on 60 public Ruby repositories and on RubyGems.org before this change:

| Fact | Measured value | Effect |
| --- | --- | --- |
| `tree-sitter-ruby` reads real Ruby | 56 of 134,626 files keep an error after one small fix | The grammar is settled |
| The released grammar keeps the length of a heredoc's word in one byte | A word of 256 letters ends the whole process | Pin the commit with the fix |
| Ruby parses as fast as PHP | 6.4 MB/s, PHP 6.0 MB/s and C# 5.5 MB/s on one machine | A scaled PHP read has 7.3 s of its 45 s left |
| Most repositories hold templates | 58 of 60 have ERB, 10 have Haml, 3 have Slim | A Rails page reads its rows there |
| ERB reads as Ruby in place | 17,018 of 17,021 templates parse with no error | One reader serves code and templates |
| Locks are common and gemspecs too | 47 of 60 have a `Gemfile.lock`, 24 have a gemspec | Both are read |
| One gem's version list is small | 23 KB for `rack`, 2.1 MB for `sorbet-static`, the largest found | One request gives versions, dates and Ruby requirements |

PHP's link step is the base. `php_syntax/` holds about 22,000 lines, and about two thirds of them name nothing of PHP:
packed facts, value types, loaded relations, loops, called queries and the Security search.

## Goals / Non-Goals

**Goals:**

- Keep every check name, result field, size limit, time limit and memory limit that exists.
- Keep every PHP result as it is, byte for byte, while Ruby takes PHP's link step into use. Three gaps are closed for
  both languages, and section 3 names them.
- Prefer a missed candidate to a wrong one. A static candidate is a lead that a model spends money on.
- Say in a lead what helps. `includes` does nothing for `rental.bikes.count`.

**Non-Goals:**

- No Ruby code of a repository runs, and neither do its Gemfile, gemspec, Rakefile and templates.
- These stay unread: RBS and RBI files, Sinatra's inline templates after `__END__`, Liquid, the inflections of Rails,
  columns from `db/schema.rb`, Trailblazer's operations and Hanami's container keys.
- No type inference beyond the listed proofs. Ruby has no types, and a guess makes a wrong lead.
- No Tech Stack recommendation is tested against the repository. That rule covers every ecosystem.

## Decisions

### 1. The grammar is pinned to the commit that fixes its scanner

`tree-sitter-ruby` comes from its repository at commit `ad907a69`. ast-grep's own Ruby feature stays off, because two
versions of one grammar cannot be linked together. A test reads a heredoc word of 300 letters. The first build on a
machine downloads the repository's history, which is 320 MB and takes about 3 minutes. CI caches it, and the image build
runs only if the pull of the published binary fails.

`ruby_text.rs` prepares a text before the parse, and every position stays:

- It puts `_` where an `&` ends a line after a comma, which fixes 55 of the 111 files with an error.
- It writes `def event = raise Fault, "…"` as `raise(Fault, "…")`. Without the parentheses, the grammar can lose the
  class around such a method.
- It cuts the text at a `=begin` with no `=end`.

A `.rb` file with `<%=` below a `templates` folder is a generator's template and is read as lines.

*Rejected:* the released version 0.23.1, because one file could end every read that holds it.

### 2. Templates are read as Ruby in place

```text
<% @rentals.each do |rental| %>        @rentals.each do |rental| ;
  <td><%= rental.customer.name %></td>          rental.customer.name ;
<% end %>                              end ;
```

- **ERB.** Everything that is no code becomes a space, and `;` takes the place of `%>`. Lines and columns stay.
  `printed_values` keeps where a tag prints and if it prints raw, because `<%=` and `<%` look alike afterwards.
- **Haml and Slim.** One step turns indentation into Ruby. It keeps the lines, writes the code of each line and puts
  `end;` before the next line that is not deeper. `else`, `elsif`, `when`, `in`, `rescue` and `ensure` continue a
  block. Each of the two has its own small function that says what a line holds: code, printed code, attributes, a
  text with `#{…}` or a filter.
- **Ruby templates.** `.jbuilder`, `.rabl`, `.arb`, `.builder` and `.prawn` files are Ruby and need no step.

`erb`, `haml` and `slim` stay line languages with names of their own. They get references, calls and checks and no
symbols, so they are never in `syntaxLanguages`, and a Topic with only templates gets no refresh.

*Rejected:* a Haml or a Slim grammar. Both would be another dependency, and neither says where a block ends in Ruby's
terms. *Rejected:* rows and loops from text rules, as for Blade. Those follow no nested loop and no partial.

### 3. Ruby and PHP share one link step

```text
Ruby file ──parse──▶ tree ──one walk──▶ symbols, gem uses, packed facts ─┐
PHP file ───parse──▶ tree ──one walk──▶ symbols, packages, packed facts ─┤
                                                                         ├─▶ link, one language after the other
Gemfile, gemspec ────────▶ projects, folders, versions ──────────────────┘      ──▶ references, calls, candidates
```

The part of `php_syntax/` that names nothing of PHP moves to `untyped_languages/`, with names that fit both languages:
`PhpFileFacts` becomes `FileFacts` and `PhpExpression` becomes `Expression`. PHP keeps its reader, namespaces, Composer
folders, facades, bindings, repositories, Blade, Twig and rule files. `ruby_syntax/` holds Ruby's reader, templates,
constants, projects, routes, class body calls, gem uses and rule files.

A language gives the link step two things:

- its data (`LanguageData`): its grammar, whether names ignore letter case, the signs between names and its registry
- its rules (`LinkedLanguage`): the class behind a written name, because PHP knows a full name in its file and Ruby does
  not, what a call and a property return, and the links that only it has, such as routes and rendered templates

The rest is shared: the facts, the index of types and members, queries and rows, relations and what a query loads, loops
and closures, the checks of every kind and the rows that a page or a serializer gets. The link of the files runs on the
read's threads. The result is the same as with a single thread.

The move changes no PHP result. The crate tests of PHP and its golden results stay as they are, so a changed result
fails the gate. Three fixes change PHP results on purpose. The text of a query stays its text if it grows in a branch,
an address keeps its written host up to a `?` or a `#`, and the search for a method visits each type once.

*Rejected:* a copy of the link step for Ruby. It would be 14,500 lines twice, and each later fix would be needed twice.
*Rejected:* Ruby on the typed link of Java and C#. That one starts from declared types, and Ruby has none.

### 4. Constants resolve after every file is read

A file stores a constant as it is written, with the index of its lexical scopes. The link step finds the type:

1. **Declared.** The table of all declared constants, in Ruby's order: each lexical scope from the inside out, then the
   ancestors of the innermost class, then the top level. `class A::B` opens one scope. Each prefix of a declared name
   is a module, so `Reports::Daily` makes `Reports` known.
2. **By path.** Zeitwerk's rule: the path below an autoload folder names the constant. It counts only for a file that
   the read holds no text of, and for a file that declares no constant. A file that declares other constants is never
   the file of the one that its path names.
3. **In another project.** An engine shares modules with its app. If the project of the file only opens a module, the
   search goes on in the other projects, for the missing part and for the whole name.
4. **Neither.** The constant belongs to a gem or to Ruby. It is unresolved only if its first part is the project's own.

Two written forms keep their full names. `class Fleet::Report` inside `module Fleet` is `Fleet::Report`, and
`Fleet::LIMIT = 5` declares a constant of `Fleet` in any file.

**The path rule** compares path and constant without underscores and letter case. `HTMLReport` and `html_report.rb` both
become `htmlreport`, so acronyms and custom inflections work and no inflection file is read. The key is a 64-bit hash
with a file index, 16 bytes for each file. Of 54,971 files below `app/*` and `lib` in 60 repositories, 48,257 declare
the constant that their path names, 6,017 declare another one and 697 declare none.

**Autoload folders** are each folder below an `app` folder, each `concerns` folder below that, `lib`, and the literal
paths in `autoload_paths`, `autoload_once_paths`, `eager_load_paths` and `push_dir`. A folder that `collapse` names adds
no part to a constant. A project is a folder with a `Gemfile`, a `gems.rb`, a gemspec or `config/application.rb`. A file
looks in its own project or pack first, then in the gems that its Gemfile loads with `path:`, then in the others. If two
files of that project have the name, the code references both. In a project that the first one does not load, the
constant gets a file only if no second file has the name.

*Rejected:* a Ruby camelizer with the repository's inflections. The configuration is code, gems bring inflections of
their own, and the comparison without letter case finds the same file.

### 5. A class can have several parts

One type can be open in many files. Its methods, relations and mixins go into one table by type and name, so a module
that 20,000 files open costs one lookup. A call names the file that declares the method.

A reference to the class alone needs one file. It is the file whose path names the constant, or else the part with a
parent class, or else the only part with something of its own. Two kinds of types have no file, so naming them gives no
reference:

- a module that its files open only as a namespace, for the types in it
- a class or a module that belongs to Ruby or to a gem of the project by its name, such as `String` or `Devise`

**Methods outside every class.** Ruby lets all code call one, but only after something has loaded its file. A call
reaches the method of its own file, or else one of a file that it loads by a literal path, of `config/initializers/`, or
of the support files of the same tests. A method in a block, as in `RSpec.describe do` or `Class.new do`, belongs to its
file alone.

### 6. Mixins, delegation and aliases are re-exports

Incremental planning treats a call as one through a re-export if the named file declares no such name and another file
exports it. Ruby's calls fit that rule without a change to it:

| Ruby | Reference | Call |
| --- | --- | --- |
| `include Payable` in `rental.rb`, `rental.mark_paid` | `rental.rb` and the caller to `payable.rb` | `mark_paid` with the path of `payable.rb`, as PHP does for a trait |
| `extend`, `prepend`, `class_methods do`, `included do` | The same | The same |
| `delegate :email, to: :customer` in `rental.rb` | `rental.rb` to `customer.rb` | `email` with the path of `rental.rb` |
| `prefix: true`, `prefix: :owner` | The same | `customer_email`, `owner_email` with the path of `rental.rb` |
| `def_delegators :@totals, :net` | The file to the class of `@totals` | `net` with the path of the file |
| `alias_method :sum, :total`, `alias sum total` | None | `total` with the path of its file |
| `LegacyTotals = RentalTotals` | The file to `RentalTotals` | The class with the path of the file |

**Class methods of a module** run on the class that takes the module in. That holds for `extend`, for a nested
`ClassMethods`, for `class_methods do` and for the hook `def self.included(base)` with `base.extend`, `base.scope` or
`base.class_eval do`. So `where(…)` in such a method is a query of that model.

The stored baseline keeps the calls whose named file does not declare the method, once per file and with no line, as
today. Those are the calls through a delegation or an alias. A method made by `delegate` is no symbol, because a symbol
would end the walk at the wrong file. A changed concern selects its callers in one step, because each caller references
its file.

### 7. A value takes its class from proof

| Proof | Example |
| --- | --- |
| A query, a scope or a finder of a model | `Rental.where(…)`, `Rental.open_rentals`, `Rental.find(id)` |
| A relation of the row's class | `rental.customer`, with `class_name`, `through`, `source` and `source_type`. A polymorphic relation has no class |
| A constructor or a constant | `RentalTotals.new(rental)`, `Price = Struct.new(…)` |
| The source of a block | `rentals.each { \|rental\| … }`, `it`, `_1`, `each_with_index`, `each_with_object`, `zip` |
| The last expression of a method | `def rentals = Rental.limit(20)` |
| An instance variable of the class | `@rental` from `initialize`, a filter, or an action for its template |
| What selected code passes to a parameter | `RentalTotals.new(rental)` gives `initialize(rental)` its row |
| A YARD or a Sorbet type | `@param rentals [Array<Rental>]`, `sig { params(rental: Rental).void }` |
| A name for the row of a request | `current_admin` for the model `Admin` and `@current_account` for `Account`, if the project declares that model and no code shows the class. Devise is one case, and `def current_user = context[:current_user]` in a GraphQL type is another |
| `CurrentAttributes` | `Current.user` takes the class of what selected code assigns to it, also through `delegate` |

- **A call with no arguments is a relation only if the receiver's class declares one.** `rental.customer` is a relation
  of `Rental`, and `rental.status` is not.
- **A bare name is a local variable, then a method of the same object.** In a template it is a helper: every module
  below `app/helpers`, and what a controller names with `helper_method`.
- **The class of a relation** comes from `class_name`, from `source_type` or from the relation's name. A `with_options`
  block gives its options to each relation inside. `rental_items` becomes `RentalItem` by three plural endings and a
  list of irregular words. They give what Rails gives for all 677 last words of the 1,997 `has_many` names in 60
  repositories.
- **Rails looks for that class from the inside out.** `has_many :lines` in `Billing::Invoice` tries
  `Billing::Invoice::Line`, `Billing::Line` and then `Line`. If no selected class has one of the names, the relation has
  no class. Its read still counts as a query.
- **A parameter** is checked once for each kind of row that callers pass, at most eight of them. The caller with the
  most new rows comes first, and from the fifth check on one check takes the rows of all others and names none of them.
  A method whose callers are all unknown has no class for it. The class feeds the Performance checks alone. It adds no
  call and no reference, because the file with the parameter does not name it. The file with the fewest checks comes
  first, so that the rows of the other files reach a file before its last check.
- **The rows of a parameter with a type comment** bring the relations that the callers load. If no caller passes known
  rows, they bring every relation that their own file loads anywhere, because their query is somewhere else. One last
  check of the file finds that out.

*Rejected:* the class from any other name of a variable. `order` is an order in one file and a sort direction in the
next.

### 8. A relation runs where its rows are read

An ActiveRecord relation is a query that has not run. `where`, `order` and `includes` build it, and `each`, `map`,
`to_a`, `size`, `first`, `render json:` and a loop run it. The same holds for Sequel, Mongoid and ROM.

- **`unboundedRead`** needs a read of rows and no limit. The lead stands at the line that builds the query, because the
  limit belongs there. A list of ids, a page and `find_each` are limits. A call that returns no rows, such as `count` or
  `pluck`, gives none, as in PHP.
- **An action's instance variable** counts as read if it holds a query with no limit when the action ends, because the
  template reads it. This holds too if the selection has no template that names it. It gives none if a method of the
  file replaces it with a limited one, if the template never names it, or if it is the search object of Ransack.
  The reader does not look for a `limit` in the template.
- **The map's query lines** are the calls that run a query and the last call of each query that a file leaves to other
  code. A controller whose template reads the rows keeps its database subject that way. A relation with no condition of
  its own and the scopes of a model add no line.
- **`loopQuery`** needs a loop over data and a query, a write or a relation that nothing loaded. Three kinds of calls on
  a relation are told apart by the lists in `rules/ruby/repositoryMap.yml`, each tried on Rails 8.1:

| Kind | Examples | Lead in a loop |
| --- | --- | --- |
| Uses the loaded rows | `each`, `map`, `size`, `first`, `any?`, `empty?`, `pluck`, `sum` with a block | Only if the relation is not loaded |
| Runs a query each time | `count`, `exists?`, `find`, `find_by`, `sum(:cents)`, `reload`, `where` with a read after it | Always. The observation says that `includes` does not help |
| Runs nothing | `where` with no read after it, `build`, `new`, `loaded?`, `to_sql` | Never |

- **Loaded relations** follow the query through scopes, methods and templates: `includes`, `preload`, `eager_load`,
  `with_attached_…`, `with_rich_text_…`, `Preloader`, a default scope, and the parent that Rails sets on a child, also
  if a concern declares the relation. The rows of a `through` relation do not know their parent. If the reader cannot
  read an argument, every relation counts as loaded.
- **An array that Ruby makes by itself** loads a relation as `to_a` does. `late + open`, `all | rental.bikes`,
  `all.concat(rental.bikes)`, `*rental.bikes` and `Array(rental.bikes)` make one. `flat_map(&:bikes)` and
  `map(&:bikes).flatten` make one for each row. The result is an array of rows, so a `count` of it runs nothing.
- **A reader method of a plain object**, such as the one of `attr_reader :rental`, loads nothing. A relation after it
  counts, as in `label.rental.customer`.
- **A finder of a column** such as `Customer.find_by_email(email)` returns one row and runs a query.
- **A scope that a gem adds** is in no list. It counts as a query if a word after it belongs to queries alone, as in
  `Shop.within_bounding_box(box).where(open: true)`.
- **On a model's class** fewer methods start a query than on a relation. `group_by` in the body of a class is the
  project's own method.
- **`none`** runs nothing.
- **A relation's own scope** is read like a named one. `has_many :late_items, -> { includes(:bike).limit(5) }` loads the
  bikes and limits the rows.
- **A counter cache** clears `size`, `empty?`, `any?` and `none?`. The reader finds it in the child's `belongs_to` or in
  an option of the owner's relation, and never in `db/schema.rb`, because a column named `bikes_count` can hold
  anything.
- **`goldiloader`**, `strict_loading` and `ar_lazy_preload` clear relation reads for their project or query.
- **Migrations, `db/seeds.rb`, `db/data` and factories** get no Performance and no Security lead.

### 9. A block is a loop only if its method repeats over data

A block becomes the shared `Closure` context with the method that takes it. The rule file sorts the methods:

| Group | Methods | Effect |
| --- | --- | --- |
| For each element | `each`, `map`, `flat_map`, `select`, `each_with_index`, `find_each`, `times` and others | A loop if the list is data |
| For each batch | `each_slice`, `in_batches`, `find_in_batches` | One query of each batch is clear. A loop inside it is a loop |
| Once | `transaction`, `tap`, `then`, `synchronize`, `File.open`, `form_with`, `content_tag` | No loop |
| Later | `Thread.new`, `Concurrent::Future.execute`, `fork` | Its own start, outside the request |
| On its own | `lambda`, `proc` | Its own start, still a part of the request |
| Kept result | `Rails.cache.fetch`, a template's `cache`, a value that `Current` keeps | Clear |

A list that the code writes itself does not grow: a literal, a constant with one, `5.times`, a range of numbers, `%w[]`,
an enum. A list that starts empty and gets elements in a loop does. A `||=` in a method of the same object clears the
call, and one in a method of the loop's own row does not, because each row is another object.

A method that no list names gives its block no loop. If a method of the repository yields in a loop, its block is one.
On a query such a block still gets the query, as in `with_write_lock do |topics|`, and on a model's class it gets
nothing.

### 10. Templates are checked through the action that renders them

The link step joins an action to its template: by the action's own path, by `render` with a literal name, `:template`,
`:partial`, `:collection`, `:layout` and `render @rentals`, and by a component's own path. The template gets the
instance variables of the action and of the filters that run before it, and the values that `render` passes. It finds
the file as Rails does:

- **Parent controllers.** A name with no folder is looked for in the controller's own folder, then in the folder of each
  parent. `render "flash"` finds `application/_flash.html.erb`, and an action with no template takes the parent's.
- **A namespace.** `render @rentals` inside `Admin::RentalsController` renders `admin/rentals/_rental`.
- **Several formats.** `index.html.erb`, `index.turbo_stream.erb`, `index.json.jbuilder` and `index.html+phone.erb` all
  belong to `index`. Each one is checked.

A template is checked once for each kind of rows that its callers give, and at most eight times. One finding stays for
each line, and its observation names the code that passed the rows, as in `with rows from RentalsController.index`. The
action of a mailer renders its template the same way. A template that no selected code renders gets no candidate from a
value, and neither does the layout around every page, because each controller would lead to it.

Serializers work the same way: the code that gives them rows decides what is loaded. The rule file names the classes of
ActiveModel::Serializers, Blueprinter, Alba, jsonapi-serializer, Grape entities and GraphQL types, and the reader turns
each member that a macro such as `has_many` or `field` shows into a call on the row. What a library does not read gives
no lead: jsonapi-serializer takes a `belongs_to` from the key column, and ActiveModel::Serializers shows one level of
relations. The reader knows the calls of jbuilder and RABL, and a RABL template passes its row on through `extends`.
ViewComponent and Phlex get their rows through the constructor.

*Rejected:* a lead for each relation that a template reads. In 60 repositories most of them are loaded by the
controller, and a wrong lead costs money.

### 11. Request, fan-out, model and worker checks use rule lists

- **Request code** is a controller, a channel, a Rack middleware, a Hanami action, a Sinatra, Roda or Grape block and
  each file that one of them references without a job between them. `perform_later` ends the request. A job that
  `perform_now`, `perform_inline` or `perform_sync` starts runs in it, and the map lists the call of its `perform`. A
  request in the job's own `perform` still gives no lead, because other code can put the same job on a queue. The reader
  leaves out the code that says itself that no request runs it: a job, a console command, a mailbox, a rake task, a
  schedule, a migration, a seed, a thread, a promise, the folders `bin/`, `config/` without its routes, `exe/`,
  `lib/tasks/`, `script/` and `scripts/`, and the job folders below `app/`, such as `app/workers/`. A callback of a
  model, `after_commit` included, runs in the request that saves the row. The finding pass follows the references for
  all other code.
- **Routes.** `config/routes.rb` and the files that it draws reference the controller that a route names, with
  `namespace`, `scope`, `module:` and `controller:`. A changed controller brings only its own route entry, as in PHP.
- **Releases** are found in `config/deploy.rb`, a deploy task and settings files. Code below `app/` and `lib/` deploys
  nothing, although a model can be named `Deployment`.
- **Clients** are listed by class and method: Net::HTTP, Faraday, HTTParty, RestClient, Typhoeus, Excon, HTTP.rb,
  HTTPX, Curb, Patron, `URI.open`, the AWS and Google clients, `deliver_now` and `sleep`.
- **Fan-out** is one thread, fiber, promise or async task for each element of a list with no limit around it. A pool's
  own size, `in_threads:`, `executor:`, a semaphore, `each_slice`, a wait in the same round and a list that the code
  writes itself are limits. A task in a `while` loop or in `count.times` gives none, and neither does one over a list
  whose origin is unknown. A pool that the code limits by hand, as with `threads.shift.join if threads.size >= 5`, stays
  a lead.
- **Model clients** are listed by class, with the method that sends the request read from each gem's source. Some
  methods send one only with an argument: `client.chat(parameters: …)` does, and `client.chat` alone is a part of the
  client.
- **Workers** are listed by parent class, mixin and call: ActiveJob, Sidekiq, Resque, GoodJob, Solid Queue, Delayed Job,
  Sucker Punch, Que, Shoryuken, Sneakers, Karafka, whenever, Clockwork, rufus-scheduler and sidekiq-cron. The base class
  that Rails writes into an app, `ApplicationJob`, is no worker itself.

### 12. Security checks need a value that can change

The operations and the values that clear them are in `rules/security/ruby/`, and each one was tried on the real gem. A
row gives the operation, the argument that matters and the check name. PHP's search for a value that can change does the
rest. These points are Ruby's own:

| Operation | A lead needs |
| --- | --- |
| `where`, `joins`, `group` and others | A text. A hash and a fixed text with `?` or a named placeholder are clear |
| `order`, `pluck` | A text and Rails before 6.1. An unknown version counts as new |
| `YAML.load` | A value that can change and Ruby before 3.1. An unknown version counts as new |
| `send`, `constantize`, `require` | A name that the request holds, because most of these names are fixed |
| `class_eval` with a text | A text that the request or a row holds, because class macros build methods from names |
| `File.read(path)` | A path that the code joins, or one that the request or a row holds |
| `Net::HTTP.get(URI(address))` | Any host that can change |
| `Net::HTTP.new(host)`, `client.get(address)` | A host that the request or a row holds, because most are settings |

A bare `File.read(path)` in a method of a library gave hundreds of leads in 85 public gems. The caller chooses the path
there, so it counts only if the request or a row reaches it.

**What counts as request data.** `params`, `request` and `cookies` of a controller, of a class whose parent comes from a
gem and of a concern. The parameters of a channel's action and of a GraphQL resolver, the `mail` of a mailbox and the
`env` of a Rack app count too. A job's arguments count for nothing by themselves. `ENV`, credentials and
`Rails.configuration` are settings, which no visitor chooses. A column of a row counts in the table above, because a
visitor may have typed it earlier. A column whose name ends in `_id` holds a key, and no visitor's text, only if a
relation, a class or a method has the name in front of it. A YARD comment proves nothing here, because no one checks it.

**How a value is followed.**

- **Into methods of the project.** The result of a method is fixed for a check if every value that it returns is fixed
  for that check. If subclasses override the method, each of their results has to be fixed too. A method can also pass
  its argument on, or add to it as `append_title(sql, title)` does. The reader knows for each argument if it can reach
  the result, so a helper that binds its second argument clears `like("number", params[:query])` and not
  `like(params[:column], "open")`.
- **Through changes in place.** `<<`, `concat`, `insert`, `sub!`, `sql["TITLE"] = title` and `uri.host = name` change
  the variable. A text that grows in a branch, or after one, stays the text of its query. A list grows with `<<`,
  `push`, `append`, `insert`, `concat`, `unshift` and `prepend`. Its items are parts of a query after `join`, and words
  of a command.
- **From one method to the next.** An instance variable keeps what a visitor sent, also from a `before_action` of a
  parent class. A guard in another `before_action` clears it, as a guard in the action does.
- **In any order.** A method that needs the result of another one is read again when that result changes, up to eight
  times. A search keeps nothing that needs a result which can still change, because every method that returns the same
  value has to wait for it. So the answer does not depend on which thread meets a name first.
- **Past checks.** `FIELDS.include?(field)` in a condition, a guard clause or a `case` clears the value in the code that
  it guards. A guard has to leave the code each time, so `return if open?` inside it proves nothing. A list whose name
  says that a visitor fills it, such as `params` or `cookies`, checks nothing, and neither do the rows of a table. The
  check ends where the code assigns the variable again or adds a value to it.
- **By what a check leaves open.** A comparison with written values clears every operation. A pattern clears a query, a
  command, a path and a page if it lets nothing but letters, digits, `-`, `_` and `.` through, because a space or a
  quote ends a word of a command or of a query. The name of a class or a method stays open after a pattern, because
  `Kernel` fits it too. A host stays open after a pattern that allows a dot, and a check of `URI(url).host` clears the
  address alone.
- **Only by an escape for that place.** `sanitize_sql` gives a text back unchanged, so only its form with a list binds
  values. `quote_string` puts no quotes around its value, so it counts only between quotes. An escape for a pattern, a
  shell or an address clears no query.
- **By what the call means.** The reader writes some calls down as the value that they stand for. `system("convert",
  name)` gets a list of words and `system("sh", "-c", text)` the text. `Rails.root.join("exports", name)` is a joined
  path. `URI.join(base, path)` is either address, because a whole address wins over the first one.

**Which output is HTML.** The reader writes down each value that a template prints and each text that a route returns.
In Rails, `raw`, `html_safe` and `<%==` are leads. In Sinatra and Roda the plain `<%=` is, unless the app turns escaping
on. The gems of the project tell the framework. In a project with both kinds, a template is one of Rails if it is below
`app/` or names its format, as `show.html.erb` does. An escape clears only the text inside its own brackets.

**A file with more than 32,768 operations** stays unread, and the read says so. So does one with more than 65,536 values
or with lists of more than 262,144 values together. PHP has the same limits and keeps what fits. The longest test file of
60 public Rails apps has 19,953 operations, and the longest file of 85 public PHP apps has 2,644.

**Only Security trusts a check.** `if FIELDS.include?(name)` makes `name` safe to put into a query, and Performance
still asks what `name` is. A class name in a `when`, as in `when String`, checks no text. A check of an object says
nothing about the texts that the object holds.

`permit!`, `VERIFY_NONE` and `skip_forgery_protection` are no operation with a value. They widen a Security subject by a
line pattern beside the reader, so the model reads the file and no check name is new.

### 13. What metaprogramming hides

A hidden call gives no edge and no candidate. Its file stays in the selection of every read with all of its other
results, and the finding pass still reads its code.

| Form | What the reader does |
| --- | --- |
| `method_missing`, `respond_to_missing?`, `delegate_missing_to` | No call for the names that it answers |
| `send(name)`, `public_send(name)`, `method(name)` | A call only if `name` is a literal |
| `define_method(name)` in a loop over names | No symbol and no call. With a literal name it is a method |
| `const_get(name)`, `name.constantize` | A reference only if `name` is a literal |
| `class_eval` and `instance_eval` with a text | Nothing in the text is read |
| `class_eval do`, `included do`, `class_methods do` | Read as a part of the class that the receiver or the mixin names |
| Refinements | The methods inside are symbols, and no call names them |
| Methods that Rails makes from columns, enums and `find_by_…` | The class is referenced, and no call is recorded |
| Methods that a gem adds to a class | A gem use of the class body call, and no call of the methods |
| `Module.new do`, `Class.new(Parent) do` | A class if a constant takes it |
| Callbacks and filters named by a symbol | The method of the class, its mixins or its parents is referenced |
| Single Table Inheritance and polymorphic relations | The base class. A polymorphic relation has no class, and its read counts as a query |

*Rejected:* an edge to each class that declares a method of the called name. A common name such as `call` or `perform`
would join half of a repository.

### 14. Quality claims nothing about unused Ruby

Rails calls actions, filters, callbacks, helpers, policies, serializers, tasks and migrations by name. Quality
therefore lists no unused Ruby file, class, method or gem and no import cycle, as for PHP. Length, nesting, many types
in one file and repeated blocks work as in other languages. A module that only holds other declarations is no type, and
neither is an error class with no body. The duplicate search leaves `require` lines out.

A `do` block counts toward the length and the nesting of its method, and a block in braces only toward the length,
because `rentals.map { … }` is one expression. On 85 public gems this gives 1,291 leads, and counting every block 1,614.
Nothing nests outside a method, so a deep `describe` in a test, a route file and a schema give none.

### 15. The selection reads names by their neighbors

- `vendor/` and `coverage/` are excluded at any depth, so `vendor/bundle/` is out too. Below `app/<folder>/` the name
  `vendor` is a namespace, because a shop with several sellers has `app/models/vendor/`.
- `tmp/`, `log/`, `public/assets/`, `public/packs/` and `public/packs-test/` are out only beside the Gemfile, the
  `gems.rb` or the gemspec of a project with Ruby code. `log` and `tmp` are common package names in other languages, and
  a Gemfile can sit beside them only to install a tool.
- `config/master.key`, `*.key` below `config/credentials`, `*.yml.enc` and `.bundle/config` are out for every kind.
- A `spec` folder is a test folder for the Ruby files in it, as `test/` is today. Of Cucumber's `features/` only
  `step_definitions` and `support` are, because an application can name a folder of its own `features`.
- Folders below `app/<folder>/` and `lib/` are namespaces: `app/models/ci/build/` is production code. Test, generated,
  fixture and snapshot names stay categories in both, and `vendor` does below `lib/`. The path alone decides, so a
  stored finding needs no Gemfile to be classified.
- `db/schema.rb` and `db/structure.sql` stay for Performance as evidence about indexes. The other kinds leave them out
  as generated.
- A `Gemfile` with no Ruby code in its folder or below it qualifies nothing. A `Rakefile` and `fastlane/` do not count
  as code, because the repository of an iPhone app has both. If such a repository also holds a script, the names of the
  gems decide: a Gemfile with only phone tools adds no package.
- New endings: `.rake`, `.gemspec`, `.ru`, `.erb`, `.haml`, `.slim`, `.jbuilder`, `.rabl`, `.arb`, `.builder` and
  `.prawn`, with the names `Gemfile`, `Rakefile` and `Capfile`. Three of them have a second meaning. `.arb` counts only
  below a `views` folder or as `.html.arb`, because Flutter keeps translations in `.arb`. `.ru` counts only with one dot
  in the name, because `index.html.ru` is a page in Russian. `Dockerfile.builder` is no template.
- `gems.rb` declares gems, but below `lib/` or `app/<folder>/` it holds a class `Gems`.

### 16. Incremental reads use the edges of both maps

`ruby` joins `SYNTAX_LANGUAGES`, and `LATER_SYNTAX_LANGUAGE_PATH_PATTERNS` gets a pattern for the endings and names
that are parsed as Ruby. `.erb`, `.haml` and `.slim` are not in it, because a Go or a Java repository can hold them. The
map version stays 2, so a Topic with no Ruby keeps its baseline. `config/routes.rb` follows the rule that PHP's route
lists have: a route file brings a changed controller's own work and not the work of every controller. `routeLists.ts`
holds the rule for both. A route file that another one draws is a part of the same list, in Laravel too.

In a split read a constant still resolves by its path, because each batch gets all selected paths and the Gemfiles.
Links that end at their batch are in the spec: a class that only its declaration names, a relation's model and a
template's action.

### 17. Tech Stack joins a use to a gem by what the gem publishes

Nothing in Ruby code says which gem a constant comes from. `Gemfile.lock` lists names and versions alone, and a gem
named `rack-cors` declares `Rack::Cors` while `ruby-openai` declares `OpenAI`.

1. **The reader knows the names.** `crates/source-reader/data/gem-contents.json` holds the shortest names that tell
   3,411 public gems apart: constants, `require` paths, and the methods for a class body and for a template. The reader
   lists a use only if its name is in that list, with every gem that declares it. A name that the repository declares
   itself comes first, as in Ruby, and the longest name wins. A file keeps 200 uses, the first one of each name first
   and the helpers of a template last.
2. **The pipeline knows what a gem brings in.** `gemDependencies.json` holds what 3,445 gems need, with a mark for a gem
   that is needed in the gem's own version, and the 89 gems that Ruby ships. A repository with no lock uses it in place
   of the lock.
3. **The lock finds the direct gem.** `ActiveRecord::Base` belongs to `activerecord`, which the Gemfile does not name.
   The use goes to the first that fits: the gem itself if it is direct, the only direct gem that requires it with `=`,
   the only direct gem that brings it in, `rails` if it does, or none. In 45 public apps 85.5% of 72,613 uses reach a
   direct gem, and 72.1% do without the step for `rails`.
4. **Ruby's own libraries.** `json` or `logger` counts only if the project lists that gem. `JSON.parse` works with Ruby
   alone.
5. **A script writes both lists.** `bun run gem:contents` reads the newest release of each listed gem on RubyGems.org
   and runs the source reader on its files. A listed name stays as long as its gem still writes it. A new name goes to
   the gem whose file or name fits it best, and to none if several gems fit it equally well. Methods come from a review
   of public apps, so the script only drops a method that its gem no longer writes. Tried on each fourth listed gem as
   if it were new, the script finds the reviewed constants of 818 of 861 gems.

| Step | Rule |
| --- | --- |
| Declared gems | `gem` lines and the gemspecs beside the Gemfile. `ruby` and `bundler` are none |
| Kind of source | RubyGems.org or its copy `gem.coop`, another server, `git`, `path`. Two top-level sources leave a gem's server unknown |
| Installed version | The lock beside the Gemfile. An engine's gemspec takes the lock of the Gemfile that loads it with `path:` |
| No lock | One exact requirement gives a version |
| Outdated lock | A locked version that the requirement does not allow is a coverage gap |
| Ruby version | `.ruby-version`, `.tool-versions`, `ruby` in the Gemfile, the lock's `RUBY VERSION`, then the gemspec's lower bound |

The crate reads the Gemfile and the gemspec, because both are Ruby. TypeScript reads the lock, as it reads
`Cargo.lock`. `rubyGemVersions.ts` compares versions and requirements as `Gem::Version` and `Gem::Requirement` do.

*Rejected:* a similar name. `rack-cors` fits and `ruby-openai` does not. *Rejected:* a fetch of the installed gem
during an Inspection. It would download and unpack 100 archives for each read. *Rejected:* the lookup of names in the
pipeline. The reader would have to list every name that no file declares, and a read at the size limit then takes 438 MB
in place of 361 MB. *Rejected:* a packed table, as for .NET. The list is small enough to review as text.

### 18. RubyGems.org is asked only for public gems

`https://index.rubygems.org/info/<gem>` is the document that Bundler itself reads. It holds each version with its
publish time, checksum, dependencies and Ruby requirement, and it has an entity tag. The client reads it through
`readRegistryDocument`. The largest list found is 2.1 MB, so the limit is 8 MB. If a gem has a later stable release than
the installed one, the client also reads `rubygems.org/api/v2/rubygems/<gem>/versions/<version>.json` for the newest
one. That document has the links to the source and the changelog.

- **Rate.** RubyGems.org allows ten requests a second. All worker processes share one slot for each 200 ms.
- **Retries** go through `runWithRetries`. A registry that stays down ends the lookups with a gap for each gem.
- **Public repository.** A gem is looked up only if the lock or the Gemfile says that it comes from RubyGems.org.
- **Private repository.** A name is sent only with a proof from outside of that repository: our own read of a public
  repository returned the gem and the version, or `gemDependencies.json` holds the gem, because its row was read from
  RubyGems.org. A company mirror writes `remote: https://rubygems.org/` into a lock too, so the lock proves nothing. For
  a gem that only our own read proves, a checksum in the lock has to be one that RubyGems.org returned.
- **No abandoned gems and no replacements.** RubyGems.org has no field for either, so Ruby gets features to adopt and
  package changes to review.
- **A release's notes** need a tag that names the gem and the version, a plain version tag in a repository that has the
  gem's name or its gemspec at the root, or a tag or changelog that the release itself links. `rails/rails` tags all of
  its gems at once. These proofs find the newest release of 332 of 365 public gems.
- **A changelog** is read at the release's tag, or at the newest commit if no tag is proven. Its headings name the
  newest version in 248 of 292 changelogs.
- **Long notes.** A release of Rails has up to 82,000 characters of notes with a section for each gem. The limit for
  Ruby is GitHub's own, 125,000 characters. The other languages keep 12,000.
- **A name in a note** counts as a method with its class, as a constant with its module, or as a class body method that
  the note writes as code. A word alone, such as `get` or `Client`, counts for nothing.

The registry fills in one `PackageRegistry`, so lookups, limits, gaps and the public-name check are today's code.

### 19. The Fix Prompt gives Bundler's own commands

| The change | What the prompt gives |
| --- | --- |
| The requirement allows the target | `bundle update <gem> --conservative` in the folder of the lock |
| It does not | The line in the Gemfile or gemspec with its new requirement, then the same command |
| The release needs another gem at a version that a line rules out | That line with its new requirement too |
| Another gem of the lock holds it back | Its name and requirement, and what to do if the lock still shows the old version. A gem that the release needs in one exact version moves with it, so it is not named |
| The project has no lock | `bundle install`, because `bundle update` with a gem's name fails without one |
| The project has no Gemfile | No command of Bundler, because Bundler runs nothing there |

The check is `bundle check`, then `bin/rails test`, `bundle exec rspec` or `bundle exec rake test`, by the gems and
files of the project. 921 upgrades were run with the real Bundler, and three results shape the text:

- **Exit code 0 proves nothing.** If another gem holds the package back, Bundler reports "Bundle updated!" with an older
  version. The prompt says which version the lock has to show, and that another gem holds it back if it does not.
- **`--conservative` can still move another gem, even down.** An update of `rails` from 7.1.3 to 7.2.3.2 moved
  `minitest` from 6.1.0 to 5.27.0. The prompt says to read the lock's diff.
- **Another gem held back 75 of the 921.** The requirements in the lock and in the project's own lines name that gem in
  73 of them. A newer release of the gem can allow the target, and Bundler then moves both.

*Rejected:* `bundle update <gem>` with no flag. It moves the gem's own dependencies too, also those that others need.

### 20. A private gem server gets a placeholder

`packageServerFiles.ts` gets one entry for `Gemfile`, `gems.rb`, `*.gemspec`, `Gemfile.lock`, `gems.locked` and
`Rakefile`. Any other Ruby file counts too if a line of it declares a gem or a gem server, because a Gemfile can
evaluate it. `packageServerAddress.ts` gets the public hosts `rubygems.org` and `index.rubygems.org`.
`rubygems.pkg.github.com` and `gem.coop` are public, and a path on them can name a company, so the path is masked as
npm's is. Two things are new with Ruby:

- **Code in an address.** `https://#{ENV["GEM_TOKEN"]}@gems.acme.example` reads as `https://#{GEM_TOKEN}@` with a
  placeholder for the host. Any other code reads as `#{value}`, because it can hold the credential itself.
- **Credentials outside of these files.** Bundler takes the credential of a server from a variable such as
  `BUNDLE_GEMS__ACME__EXAMPLE` or from `bundle config gems.acme.example`. The secret scan finds both in a workflow, a
  Dockerfile and a script.

### 21. A short secret is masked in its own file alone

The secret scan masked each value that it found in every file. A spec with `password: "secret"` therefore turned every
`secret` in the code that a model reads into dots, in every language. In all 160,849 files of 33 public repositories the
scan hid 350,089 places, and most of them were ordinary words.

- A value of one or two words with at most 15 characters, or a number of at most nine digits, is masked only in the file
  that sets it and only as a whole word. Every other value is masked in every file, as before.
- A name, a text for people, a query, a database type and a storage key are no secrets. A key that a person typed is
  one.
- A file is a translation by its name, such as `config/locales/de.yml` or `messages_de.properties`, or by a language in
  its path below a folder such as `translations/`. A service in such a folder is code, so its passwords are masked.
- Ruby's own forms count: `config.pepper`, `ENV["KEY"].presence ||`, `JWT.encode`, `provider :github, id,`, `%q(…)` and
  others. So do the pairs of a name and a value in Heroku's, Render's and Kubernetes' files, and a key in a command.
- **The cost:** a real password such as `library` stays readable in a second file that repeats it with no name beside
  it.

The same scan hides 9,315 places now. A heredoc that is only the key, a list of keys, a key in the query of an address
and Rails' two key files give no lead. No snapshot holds those two files.

### 22. The fixture is a bike rental

`bike-rental` is a small Rails 8 application that starts, with an incremental pair that changes one concern. It holds
one page that loads a relation for each row and one that does not, a serializer, a `count` in a loop that `includes`
cannot fix, a query one method down, a web request in an action, threads with no limit and the look-alikes of each. Its
Security and Quality candidates are checked with no model. `tech-stack-ruby.json` holds the package decisions. Both
suites run first in a `ruby-release` plan, and their labels stay out of the release gate's totals.

### 23. The shared files build on C#, Vue and Svelte

Every language story changes the same lists: the languages, endings, ecosystems, registries, docs and version numbers.
Ruby's additions stand beside those of C#, Vue and Svelte, and it takes the next free numbers for the rules, the file
rules and the scanners. Each changed requirement in the specs starts from its text on main.

### 24. A repeated search has a limit that no public app comes near

A crafted repository can repeat one thing until a search over it grows with the square of its size. Each such search
has a limit, and 33 public apps stay far below it:

| What a repository can repeat | Limit | Most in one app |
| --- | --- | --- |
| Folder patterns in the settings of an app | 256 added and 256 collapsed | 6 |
| Variables that one template gets | 256 | 83 |
| Methods that a class runs before its actions | 256 | 21 |
| Templates that one file renders | 1,024 | 47 |
| Rows that code passes to templates and serializers | 1,000,000 | 14,024 |
| Enum values of one file | 256 | 28 |
| Names that the reader builds, against the bytes of the file | 10 times | 2.5 times |
| Gems of all manifests, with their texts | 32 MB | Below 1 MB |

A file or a class past a limit keeps its other results. A limit takes what comes first in the order of the texts, or it
leaves out all properties of a type. It never takes the order of the names' numbers, because these depend on the thread
that reads a name first. A search for a method visits at most 64 types and each one once, because modules that include
each other lead to the same module on many ways.

`glob_pattern.rs` reads the globs of `package.json` workspaces, .NET projects, Rails settings and `Dir[…]` in one pass
over a path. *Rejected:* a regular expression for each glob, as on main. 256 long globs filled the memory of a read.

## Risks / Trade-offs

- [Ruby has no types, and a wrong class makes a wrong lead] → No proof means no lead. Every rule has clear controls in
  its tests beside its planted case. 60 public repositories are read before the hand-off, and a sample of the leads of
  each check is checked by hand.
- [The move to `untyped_languages/` changes a PHP result] → The golden results and all tests of PHP stay unchanged, and
  the 60 PHP repositories of the last story give the same results before and after it.
- [A scaled Ruby read misses 45 s] → The first task after the grammar is a scaled measurement with symbols alone. The
  reader is made cheaper before any rule is written if it misses. Both threads that read the files link them too. The
  size limit stays. As for C#, a read may take 50 s while other work loads the machine, because production stops a read
  at 90 s. Performance needs that room: it took 46.0 s. Its second read waits about ten seconds while the worker masks
  the secrets of the first one.
- [Facts of 80,000 files pass the memory that is left] → Facts are packed, names are shared and each file's facts are
  freed as soon as no link needs them. What the reader found in a PHP, Ruby, C#, Java or Kotlin file is packed too until
  the result is written, and only the link of the file opens it. The path rule needs 16 bytes for each file.
- [The path rule joins two different constants] → It looks in the nearest project that has the name, and a declared
  constant always wins over a path. If two files of the project fit, the code references both.
- [A template is rendered in a way that the reader does not see] → No lead comes from a value with no known rows. The
  finder still reads the template with its controller.
- [The list of gem contents is behind RubyGems.org] → A gem that is not on it gets a version check and no feature
  recommendation. The report says so. A script writes the list again.
- [A repository holds hundreds of large locks] → All locks of a repository together are read up to 10,000,000
  characters, and its projects have at most 100,000 lines with a gem. Each lock past the limit is one coverage gap, and
  so are all projects past it together. The locks of a PHP repository get such a limit too.
- [A private gem has the name of a public one] → The request then sends a name that is public already.
- [Paid evals pass the limit] → Ruby suites run first. A stopped run is reported as stopped, with the unrun suites and
  their estimates.

## Migration Plan

1. No database migration. The file rule versions, the scanner versions and the reader's rule version rise, as for each
   language.
2. After the deploy the first read of a Topic with Ruby source is one full read with the reason `baseline`. A Topic with
   no Ruby source keeps its baseline.
3. An Inspection that started before the deploy finishes under the rules that it pinned.
4. A rollback restores the old image. A baseline that the new reader wrote names `ruby` in its languages, and the old
   reader ignores a language that it does not know. Nothing stored needs a change.

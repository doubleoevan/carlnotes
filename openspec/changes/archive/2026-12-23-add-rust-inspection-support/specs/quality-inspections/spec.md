# Spec Delta

## ADDED Requirements

### Requirement: Cleanup traces Rust crates from their roots

For Rust, Cleanup SHALL take each package's root files from its `Cargo.toml` as entries. It SHALL submit an
unreached file only under the package's `src` folder. It SHALL submit an unused public item only for a function, a
constant or a static that no code outside the selection can use. It SHALL submit no such lead and no unused
dependency for a package in which an import is unresolved.

#### Scenario: A file that no module declares

- **WHEN** `src/legacy.rs` sits in a crate whose roots and modules never declare or import it
- **THEN** Cleanup submits the file as a lead with no static path from a known entry
- **AND** this holds for a library crate too

#### Scenario: A Rust file outside src

- **WHEN** `tests/ui/missing_field.rs` is read by path by a test tool and no module declares it
- **THEN** Cleanup submits no unreached file lead for it

#### Scenario: Code used only inside a macro

- **WHEN** the only use of `store::count` is `println!("{}", store::count())` and `src/table.rs` is reached only
  through `include!("table.rs")`
- **THEN** Cleanup submits neither `count` as an unused export nor `src/table.rs` as an unreached file

#### Scenario: Code used only through an attribute

- **WHEN** the only use of `weight` is `#[serde(default = "crate::orders::weight")]`, and the only use of `src/codec.rs`
  is `#[serde(with = "crate::codec")]`
- **THEN** Cleanup submits neither `weight` nor the `serialize` and `deserialize` functions of `src/codec.rs` as
  unused exports, and no unreached file

#### Scenario: Code behind a re-exported module

- **WHEN** the only use of `run` in `src/services/inner/orders.rs` is `services::sales::run()`, and
  `src/services.rs` has `pub use inner::orders as sales;`
- **THEN** Cleanup submits no unused export for `run`

#### Scenario: A path that nothing explains

- **WHEN** a macro's body holds `orders::run()`, no declaration accounts for `orders`, and `src/orders.rs` declares
  `run` and `stop`
- **THEN** Cleanup submits no unused export for `run`, because the file's text holds the name
- **AND** `stop` is still a lead if no file holds its name

#### Scenario: An item exported to a linker

- **WHEN** a `pub extern "C" fn` is marked `#[no_mangle]` or `#[export_name = "parcel_init"]` and no selected file
  names it
- **THEN** Cleanup submits no unused export for it

#### Scenario: An item that a macro attribute registers

- **WHEN** a `pub fn` is marked `#[wasm_bindgen]`, `#[unsafe(no_mangle)]` or any attribute other than a
  documentation, lint, `cfg`, `inline`, `cold`, `must_use`, `deprecated`, `track_caller` or `target_feature`
  attribute, and no selected file names it
- **THEN** Cleanup submits no unused export for it
- **AND** an unused `pub fn` marked only `#[inline]` and `#[must_use]` is still a lead

#### Scenario: A public type that no file names

- **WHEN** a program declares a `pub struct`, a `pub enum`, a `pub trait` or a `pub type` that no other selected
  file names
- **THEN** Cleanup submits no unused export for it, because a public signature in its own file can need it

#### Scenario: A library's public items

- **WHEN** a library crate that can be published declares a `pub fn` that nothing in the selection calls
- **THEN** Cleanup submits no unused export for it

#### Scenario: An internal crate of a program

- **WHEN** a crate with only binary roots, or a library marked `publish = false` in a selection that holds a
  `src/main.rs` or a file of `src/bin`, declares a `pub fn` in a module file that another file imports, and no
  importing file holds the function's name
- **THEN** Cleanup submits the item as an unused export with its line

#### Scenario: A private library with no program beside it

- **WHEN** a library marked `publish = false` sits in a selection with no `src/main.rs` and no file of `src/bin`
- **THEN** Cleanup submits no unused export for it, because code outside the selection can use it

#### Scenario: A glob import

- **WHEN** a file is imported or re-exported with a glob, or the importing file holds an `include!`
- **THEN** the importer takes the whole file and Cleanup submits no unused export for that file

#### Scenario: An unused Cargo dependency

- **WHEN** a manifest declares a crate that no file of its crate imports or uses, every import of the crate resolved
  and no path is unread
- **THEN** Cleanup submits the declaration's line as an unused dependency lead
- **AND** it submits no optional dependency, no `-sys` crate and no crate that a macro's tokens or an attribute's text
  names

#### Scenario: A development dependency

- **WHEN** `[dev-dependencies]` declares a crate that no selected file uses
- **THEN** Cleanup submits no unused dependency for it, because an example or a doc test can use it and no Inspection
  reads either

#### Scenario: A crate used by another name

- **WHEN** a manifest declares `md-5` and one file of the package calls `md5::compute(bytes)`
- **THEN** Cleanup submits no unused dependency for that package, because the file holds an unknown package use

#### Scenario: A crate used by generated code

- **WHEN** a package declares `prost` and includes build script output from `OUT_DIR` or through
  `tonic::include_proto!`
- **THEN** Cleanup submits no unused dependency for that package

#### Scenario: A crate declared for its features

- **WHEN** a manifest declares `openssl = { version = "0.10", features = ["vendored"] }`, or its `[features]` table
  names a dependency
- **THEN** Cleanup submits no unused dependency for that crate

#### Scenario: An unresolved import

- **WHEN** one `use` of a crate resolves to nothing
- **THEN** Cleanup submits no unreached file, no unused export and no unused dependency for that crate
- **AND** another package of the same selection keeps its leads

#### Scenario: A package that the pass sees in part

- **WHEN** the pass sees a package without one of its selected Rust files, because the file is unread or outside the
  incremental selection
- **THEN** Cleanup submits no unreached file and no unused export for that package
- **AND** a package that the pass sees whole keeps its leads

#### Scenario: Only a Cargo manifest changed

- **WHEN** an incremental selection holds a changed `Cargo.toml` and omits its unchanged source files
- **THEN** Cleanup consults the imports and uses of the whole pinned selection before it submits an unused dependency

### Requirement: Rust structure leads use length and nesting

For Rust, Structure SHALL take leads from a function's length and nesting and from a file's length. It SHALL NOT take
a lead from the number of public items in a file or from an import cycle between Rust files.

#### Scenario: A module with several public types

- **WHEN** a 200-line Rust file declares a struct, its error enum and two traits
- **THEN** Structure takes no lead from the count of public items
- **AND** a Rust file over the file line limit is a lead

#### Scenario: Two modules of one crate use each other

- **WHEN** `src/main.rs` declares `mod limits;` and calls `limits::count()`, and `src/limits.rs` holds
  `use crate::limit;`
- **THEN** Structure takes no import cycle lead from the two files, because the modules of one crate use each other
  freely and Cargo refuses a cycle between packages

//! Reads the calls that build, change and open a web address.

use super::calls::CalledMethod;
use super::{ChildReading, RubyReader};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field};
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, Expression, FactId, NO_FACT};

/// Names the class and the function that read the text of an address.
pub(super) const ADDRESS_CLASS: &str = "URI";

/// Names the class of a gem that does the same.
const GEM_ADDRESS_CLASS: &str = "Addressable::URI";

/// Starts an address whose host the code names alone.
const ADDRESS_START: &str = "https://";

/// Lists the attributes that hold the host of an address.
pub(super) const HOST_ATTRIBUTES: [&str; 2] = ["host", "hostname"];

/// Names the method that joins addresses.
const JOINING_METHOD: &str = "join";

/// Names the attribute that gives a client of Faraday another address.
const CLIENT_ADDRESS_ATTRIBUTE: &str = "url_prefix";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the address that a method of a class builds, or nothing for any other call.
    pub(super) fn find_built_address(&mut self, class_name: &str, called_method: &CalledMethod) -> Option<FactId> {
        let file_facts = &self.fact_builder.file_facts;
        let argument_values = file_facts.list_values(called_method.argument_list);
        match (class_name, called_method.method_name, argument_values) {
            (ADDRESS_CLASS | GEM_ADDRESS_CLASS, "parse", [address_text]) => Some(*address_text),

            (ADDRESS_CLASS | GEM_ADDRESS_CLASS, JOINING_METHOD, [base_address, joined_addresses @ ..]) => {
                let (base_address, joined_addresses) = (*base_address, joined_addresses.to_vec());
                Some(self.join_addresses(base_address, &joined_addresses))
            }

            // keep only the host, because nothing else decides which server gets the request
            ("URI::HTTP" | "URI::HTTPS" | GEM_ADDRESS_CLASS, "build", [_, ..]) => {
                let host_value = self.find_option_value(argument_values, &HOST_ATTRIBUTES)?;
                Some(self.add_host_address(host_value))
            }
            _ => None,
        }
    }

    /// Returns what a call on an address gives: another address, its host or the call that opens it.
    pub(super) fn find_address_value(
        &mut self,
        receiver_child: &ChildReading<'tree>,
        object_value: FactId,
        called_method: &CalledMethod<'source, 'tree>,
    ) -> Option<FactId> {
        let argument_values = self.fact_builder.file_facts.list_values(called_method.argument_list);
        match (called_method.method_name, argument_values) {
            // take the whole address for its host, because a check looks at nothing else in it
            (attribute_name, []) if HOST_ATTRIBUTES.contains(&attribute_name) && self.holds_text(object_value) => {
                Some(object_value)
            }

            // join another address
            ("merge", [joined_address]) if self.holds_text(object_value) || self.reads_address(receiver_child) => {
                let joined_address = *joined_address;
                Some(self.join_addresses(object_value, &[joined_address]))
            }

            // read what the address leads to
            ("open" | "read", _)
                if self.reads_address(receiver_child) || self.address_values.contains(&object_value) =>
            {
                Some(self.add_address_read(object_value, called_method))
            }
            _ => None,
        }
    }

    /// Gives a variable another value after `address.host = host` and after `client.url_prefix = address`.
    pub(super) fn change_address(
        &mut self,
        object_child: &ChildReading<'tree>,
        attribute_name: &str,
        assigned_value: FactId,
    ) {
        let changed_value = match attribute_name {
            _ if HOST_ATTRIBUTES.contains(&attribute_name) && self.holds_text(object_child.value) => {
                self.add_host_address(assigned_value)
            }

            // keep the client beside its new address, because the next calls need its class
            CLIENT_ADDRESS_ATTRIBUTE => {
                let client_address = Expression::NamedArgument {
                    argument_name: self.fact_builder.intern(CLIENT_ADDRESS_ATTRIBUTE),
                    argument_value: assigned_value,
                };
                let changing_call = self.fact_builder.add_expression(client_address);
                self.fact_builder.add_expression(Expression::ChangedVariable {
                    earlier_value: object_child.value,
                    changing_call,
                })
            }
            _ => return,
        };
        self.change_variable(object_child, changed_value);
    }

    /// Joins addresses to a base address. A joined address that names a host replaces the base address.
    pub(super) fn join_addresses(&mut self, base_address: FactId, joined_addresses: &[FactId]) -> FactId {
        let joining_name = self.fact_builder.intern(JOINING_METHOD);
        let mut address_choices = vec![base_address];
        for joined_address in joined_addresses {
            let joined_argument = Expression::NamedArgument {
                argument_name: joining_name,
                argument_value: *joined_address,
            };
            address_choices.push(self.fact_builder.add_expression(joined_argument));
        }
        self.fact_builder.add_choice(&address_choices)
    }

    /// Returns the address of a host.
    fn add_host_address(&mut self, host_value: FactId) -> FactId {
        let address_start = self.fact_builder.add_text(ADDRESS_START);
        self.fact_builder.join_values(&[address_start, host_value])
    }

    /// Says whether a value is the result of `URI(address)`, `URI.parse(address)` or `URI.join(address, path)`. The
    /// reader gives each one the value of the address.
    pub(super) fn reads_address(&self, receiver_child: &ChildReading<'tree>) -> bool {
        if receiver_child.kind != RubyKind::Call {
            return false;
        }
        let read_name =
            |name_field| to_field(receiver_child.node, name_field).map_or("", |name_node| self.node_text(name_node));
        let called_names = [read_name(RUBY_FIELDS.receiver), read_name(RUBY_FIELDS.method)];
        matches!(
            called_names,
            ["", ADDRESS_CLASS] | [ADDRESS_CLASS, "parse" | JOINING_METHOD]
        )
    }

    /// Remembers the value of `uri = URI.parse(url)`, so that `uri.open` reads the page too.
    pub(super) fn keep_address_value(&mut self, value_child: &ChildReading<'tree>, assigned_value: FactId) {
        if assigned_value > CONSTANT_EXPRESSION && self.reads_address(value_child) {
            self.address_values.insert(assigned_value);
        }
    }

    /// Writes down `URI(address).open` as `URI.open(address)`, because both read the page.
    fn add_address_read(&mut self, address_value: FactId, called_method: &CalledMethod<'source, 'tree>) -> FactId {
        let address_class = Expression::ConstantName {
            constant_name: self.fact_builder.intern(ADDRESS_CLASS),
            namespace_name: NO_FACT,
        };
        let class_value = self.fact_builder.share_expression(address_class);

        // give the class the address
        let method_name = self.fact_builder.intern("open");
        let argument_list = self.fact_builder.file_facts.add_list(&[address_value]);
        self.add_named_call(class_value, method_name, argument_list, called_method.to_call_line())
    }
}

//! Checks the methods of a GraphQL type, which run once for each object.

use source_reader::read_result::ReadResult;

use crate::projects::read_beside_models;
use crate::support::list_checks;

/// Declares the class that every type extends.
const BASE_FILE: (&str, &str) = (
    "app/graphql/types/base_object.rb",
    "module Types\n  class BaseObject < GraphQL::Schema::Object\n  end\nend\n",
);

/// Names the type of a rental.
const RENTAL_PATH: &str = "app/graphql/types/rental_type.rb";

/// Reads the type of a rental beside a type whose fields find rentals.
fn read_graphql_types(query_text: &str, rental_text: &str) -> ReadResult {
    read_beside_models(&[
        BASE_FILE,
        ("app/graphql/types/query_type.rb", query_text),
        (RENTAL_PATH, rental_text),
    ])
}

/// Writes the type of the first fields around one field and its method.
fn write_query_type(field_text: &str) -> String {
    format!("module Types\n  class QueryType < Types::BaseObject\n    {field_text}\n  end\nend\n")
}

#[test]
fn runs_the_method_of_a_field_for_each_object() {
    let rental_text = "module Types
  class RentalType < Types::BaseObject
    field :id, ID, null: false
    field :customer, Types::CustomerType
    field :note, Types::NoteType
    field :bike_names, [String], resolver_method: :names_of_bikes
    field :shop, Types::ShopType

    def customer
      object.customer
    end

    def shop
      object.shop
    end

    def names_of_bikes
      object.bikes.map(&:name)
    end
  end
end
";
    let list_fields = [
        "field :rentals, [Types::RentalType], null: false\n    def rentals\n      Rental.limit(20)\n    end",
        "field :rentals, [Types::RentalType, null: true], null: false\n    def rentals = Rental.limit(20)",
        "field :rentals, Types::RentalType.connection_type\n    def rentals\n      Rental.limit(20)\n    end",
        "field :late, [Types::RentalType], resolver_method: :late_rentals\n    def late_rentals\n      Rental.late.limit(20)\n    end",
    ];
    for field_text in list_fields {
        let read_result = read_graphql_types(&write_query_type(field_text), rental_text);
        assert_eq!(
            list_checks(&read_result, RENTAL_PATH),
            [
                "loopQuery:5 Ruby Rental.note",
                "loopQuery:10 Ruby Rental.customer",
                "loopQuery:14 Ruby Rental.shop",
                "loopQuery:18 Ruby Rental.bikes.map",
            ],
            "{field_text}"
        );
    }

    // show one object
    let field_text = "field :rental, Types::RentalType do\n      argument :id, ID\n    end\n    def rental(id:)\n      Rental.find(id)\n    end";
    let read_result = read_graphql_types(&write_query_type(field_text), rental_text);
    assert_eq!(list_checks(&read_result, RENTAL_PATH), [""; 0]);
}

#[test]
fn passes_over_a_loader_that_reads_many_rows_at_once() {
    let rental_text = "module Types
  class RentalType < Types::BaseObject
    field :customer, Types::CustomerType
    field :shop, Types::ShopType
    field :note, Types::NoteType, dataload: true
    field :bikes, [Types::BikeType], resolve_batch: true

    def customer
      dataloader.with(Sources::RecordSource, Customer).load(object.customer_id)
    end

    def shop
      BatchLoader::GraphQL.for(object.shop_id).batch do |shop_ids, loader|
        Shop.where(id: shop_ids).each { |shop| loader.call(shop.id, shop) }
      end
    end
  end
end
";
    let field_text = "field :rentals, [Types::RentalType]\n    def rentals\n      Rental.limit(20)\n    end";
    let read_result = read_graphql_types(&write_query_type(field_text), rental_text);
    assert_eq!(list_checks(&read_result, RENTAL_PATH), [""; 0]);
}

#[test]
fn shows_the_rows_of_a_resolver() {
    let resolver_text = "module Resolvers
  class LateRentals < GraphQL::Schema::Resolver
    type [Types::RentalType], null: false

    def resolve
      Rental.where(late: true).limit(5)
    end
  end
end
";
    let query_text = write_query_type("field :late_rentals, resolver: Resolvers::LateRentals");
    let rental_text = "module Types
  class RentalType < Types::BaseObject
    field :customer, Types::CustomerType
  end
end
";
    let read_result = read_beside_models(&[
        BASE_FILE,
        ("app/graphql/types/query_type.rb", &query_text),
        ("app/graphql/resolvers/late_rentals.rb", resolver_text),
        (RENTAL_PATH, rental_text),
    ]);
    assert_eq!(
        list_checks(&read_result, RENTAL_PATH),
        ["loopQuery:3 Ruby Rental.customer"]
    );
}

#[test]
fn keeps_the_row_that_a_mutation_passes_to_its_own_method() {
    let base_file = (
        "app/graphql/mutations/base_mutation.rb",
        "module Mutations\n  class BaseMutation < GraphQL::Schema::Mutation\n  end\nend\n",
    );
    let mutation_path = "app/graphql/mutations/merge_rentals.rb";
    let mutation_text = "\
module Mutations
  class MergeRentals < Mutations::BaseMutation
    def resolve(rental_id:, notes:)
      rental = Rental.find(rental_id)
      notes.each { |note| merge(note, rental:) }
    end

    def merge(note, rental:)
      rental.bikes.create!(note: note)
    end
  end
end
";
    // expect the query for each note, although the method gets the rental by its name like an argument of a field
    let read_result = read_beside_models(&[base_file, (mutation_path, mutation_text)]);
    assert_eq!(
        list_checks(&read_result, mutation_path),
        ["loopQuery:5 Ruby MergeRentals.merge"]
    );
}

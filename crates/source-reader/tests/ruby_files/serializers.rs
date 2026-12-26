//! Checks the rows that code gives to the serializers of each library.

use source_reader::read_result::ReadResult;

use crate::projects::{CONTROLLER_PATH, find_check_lines, read_beside_models};
use crate::support::list_checks;

/// Stands for the rows in the statement that writes them.
const ROWS_PLACEHOLDER: &str = "ROWS";

/// Finds rows with none of their relations.
const ROWS_WITHOUT_RELATIONS: &str = "Rental.limit(20)";

/// Finds rows with the relations that the serializers show.
const ROWS_WITH_RELATIONS: &str = "Rental.includes(:shop, :customer, :note, bikes: :brand).limit(20)";

/// Finds one row.
const SINGLE_ROW: &str = "Rental.find(params[:id])";

/// Ends each line of a serializer that runs a query for each row.
const QUERY_MARK: &str = "# query";

/// Lists the lines of the serializers that run a query for each row, after a statement gives them these rows.
fn list_query_lines<'path>(
    writing_statement: &str,
    given_rows: &str,
    serializer_files: &[(&'path str, &str)],
) -> Vec<(&'path str, usize)> {
    let writing_statement = writing_statement.replace(ROWS_PLACEHOLDER, given_rows);
    let controller_text =
        format!("class RentalsController < ApplicationController\n  def index\n    {writing_statement}\n  end\nend\n");
    let mut source_files = vec![(CONTROLLER_PATH, controller_text.as_str())];
    source_files.extend(serializer_files);
    list_file_lines(&read_beside_models(&source_files), serializer_files)
}

/// Lists the lines of some files that run a query for each row.
fn list_file_lines<'path>(read_result: &ReadResult, source_files: &[(&'path str, &str)]) -> Vec<(&'path str, usize)> {
    let query_lines = source_files.iter().flat_map(|(file_path, _)| {
        let check_lines = find_check_lines(&list_checks(read_result, file_path), "loopQuery");
        check_lines.into_iter().map(move |check_line| (*file_path, check_line))
    });
    query_lines.collect()
}

/// Lists the marked lines of the serializers.
fn list_marked_lines<'path>(serializer_files: &[(&'path str, &str)]) -> Vec<(&'path str, usize)> {
    let marked_lines = serializer_files.iter().flat_map(|(file_path, serializer_text)| {
        let numbered_lines = (1..).zip(serializer_text.lines());

        // compare the end of each line
        numbered_lines
            .filter(|(_, line_text)| line_text.ends_with(QUERY_MARK))
            .map(move |(line_number, _)| (*file_path, line_number))
    });
    marked_lines.collect()
}

/// Checks that the marked lines run a query for each row, and that none does if the rows bring their relations.
fn check_marked_lines(writing_statement: &str, serializer_files: &[(&str, &str)]) {
    let query_lines = list_query_lines(writing_statement, ROWS_WITHOUT_RELATIONS, serializer_files);
    assert_eq!(query_lines, list_marked_lines(serializer_files), "{writing_statement}");

    // load the relations early
    let query_lines = list_query_lines(writing_statement, ROWS_WITH_RELATIONS, serializer_files);
    assert!(query_lines.is_empty(), "{writing_statement}: {query_lines:?}");
}

#[test]
fn finds_the_model_serializer_of_the_rows() {
    let serializer_files = [
        (
            "app/serializers/rental_serializer.rb",
            "class RentalSerializer < ActiveModel::Serializer
  attributes :id, :shop_name
  attribute(:note_text) { object.note.text } # query
  belongs_to :customer # query
  has_many :bikes, serializer: BikeSerializer # query

  def shop_name
    object.shop.name # query
  end
end
",
        ),
        (
            "app/serializers/bike_serializer.rb",
            "class BikeSerializer < ActiveModel::Serializer
  attributes :id, :brand_name
  belongs_to :category

  def brand_name
    object.brand.name # query
  end
end
",
        ),
    ];
    for writing_statement in [
        "render json: ROWS",
        "render json: ROWS, each_serializer: RentalSerializer",
        "render json: ActiveModel::Serializer::CollectionSerializer.new(ROWS, serializer: RentalSerializer)",
    ] {
        check_marked_lines(writing_statement, &serializer_files);
    }
}

#[test]
fn takes_the_model_serializer_of_the_controllers_module_first() {
    let controller_text = "module Api
  class RentalsController < ApplicationController
    def index
      render json: Rental.limit(20)
    end
  end
end
";

    // declare a serializer in the module of the controller and one at the top level
    let to_serializer = |class_name: &str, relation_name: &str| {
        format!(
            "class {class_name} < ActiveModel::Serializer\n  attribute(:name) {{ object.{relation_name}.name }}\nend\n"
        )
    };
    let api_serializer = to_serializer("Api::RentalSerializer", "customer");
    let plain_serializer = to_serializer("RentalSerializer", "shop");
    let read_result = read_beside_models(&[
        ("app/controllers/api/rentals_controller.rb", controller_text),
        ("app/serializers/api/rental_serializer.rb", &api_serializer),
        ("app/serializers/rental_serializer.rb", &plain_serializer),
    ]);

    // give no rows to the serializer that Rails passes over
    assert_eq!(
        list_checks(&read_result, "app/serializers/api/rental_serializer.rb"),
        ["loopQuery:2 Ruby Rental.customer, with rows from RentalsController.index"]
    );
    assert_eq!(
        list_checks(&read_result, "app/serializers/rental_serializer.rb"),
        [""; 0]
    );
}

#[test]
fn renders_a_blueprint_for_each_row() {
    let serializer_files = [
        (
            "app/blueprints/rental_blueprint.rb",
            "class RentalBlueprint < Blueprinter::Base
  identifier :id
  fields :due_on, :customer # query
  field(:shop_name) { |rental| rental.shop.name } # query
  association :bikes, blueprint: BikeBlueprint # query

  view :full do
    field :note do |rental, options|
      rental.note.text # query
    end
  end
end
",
        ),
        (
            "app/blueprints/bike_blueprint.rb",
            "class BikeBlueprint < Blueprinter::Base
  field(:brand) { |bike| bike.brand.name } # query
end
",
        ),
    ];
    for writing_statement in [
        "render json: RentalBlueprint.render(ROWS)",
        "render json: { rentals: RentalBlueprint.render_as_hash(ROWS, view: :full) }",
        "@rentals = ROWS\n    render json: RentalBlueprint.render(@rentals, root: :rentals)",
    ] {
        check_marked_lines(writing_statement, &serializer_files);
    }
}

#[test]
fn serializes_a_resource_of_alba_for_each_row() {
    let serializer_files = [
        (
            "app/resources/rental_resource.rb",
            "class RentalResource
  include Alba::Resource

  attributes :id, :shop_name
  attribute(:customer_name) { |rental| rental.customer.name } # query
  many :bikes, resource: BikeResource # query
  nested_attribute :texts do
    attribute(:note) { |rental| rental.note.text } # query
  end

  def shop_name(rental)
    rental.shop.name # query
  end
end
",
        ),
        (
            "app/resources/bike_resource.rb",
            "class BikeResource
  include Alba::Resource
  one :brand # query
end
",
        ),
    ];
    for writing_statement in [
        "render json: RentalResource.new(ROWS).serialize",
        "render json: Alba.serialize(ROWS, with: RentalResource)",
    ] {
        check_marked_lines(writing_statement, &serializer_files);
    }
}

#[test]
fn reads_the_keys_of_a_json_api_serializer() {
    let serializer_text = "class RentalSerializer
  include JSONAPI::Serializer

  attributes :id, :due_on
  belongs_to :customer
  has_many :bikes, serializer: BikeSerializer # query
  has_one :note # query

  attribute :shop_name do |rental, params|
    rental.shop.name # query
  end
end
";

    // the serializer of a bike gets no rows, because the keys are all that the outer one shows
    let bike_text = "class BikeSerializer
  include JSONAPI::Serializer
  attribute(:brand_name) { |bike| bike.brand.name }
end
";
    let older_text = serializer_text.replace("JSONAPI::Serializer", "FastJsonapi::ObjectSerializer");
    for serializer_text in [serializer_text, &older_text] {
        let serializer_files = [
            ("app/serializers/rental_serializer.rb", serializer_text),
            ("app/serializers/bike_serializer.rb", bike_text),
        ];
        check_marked_lines(
            "render json: RentalSerializer.new(ROWS).serializable_hash",
            &serializer_files,
        );
    }
}

#[test]
fn presents_an_entity_of_grape_for_each_row() {
    let api_text = "class RentalsApi < Grape::API
  get :rentals do
    present Rental.limit(20), with: Entities::Rental
  end
end
";
    let entity_text = "module Entities
  class Rental < Grape::Entity
    expose :id, :customer # query
    expose(:shop_name) { |rental, options| rental.shop.name } # query
    expose :bikes, using: 'Entities::Bike' # query
    expose :texts do
      expose :note # query
    end
  end
end
";
    let bike_text = "module Entities
  class Bike < Grape::Entity
    expose(:brand) { |bike| bike.brand.name } # query
  end
end
";
    let entity_files = [
        ("app/api/entities/rental.rb", entity_text),
        ("app/api/entities/bike.rb", bike_text),
    ];
    let mut source_files = vec![("app/api/rentals_api.rb", api_text)];
    source_files.extend(entity_files);

    // compare each entity with its marks
    let query_lines = list_file_lines(&read_beside_models(&source_files), &entity_files);
    assert_eq!(query_lines, list_marked_lines(&entity_files));
}

#[test]
fn leaves_out_a_serializer_that_gets_one_row() {
    let one_row_serializers = [
        (
            "render json: ROWS",
            "class RentalSerializer < ActiveModel::Serializer\n  belongs_to :customer\nend\n",
        ),
        (
            "render json: RentalSerializer.render(ROWS)",
            "class RentalSerializer < Blueprinter::Base\n  association :customer, blueprint: CustomerBlueprint\nend\n",
        ),
        (
            "render json: RentalSerializer.new(ROWS).serialize",
            "class RentalSerializer\n  include Alba::Resource\n  attribute(:customer) { |rental| rental.customer.name }\nend\n",
        ),
        (
            "render json: RentalSerializer.new(ROWS).serializable_hash",
            "class RentalSerializer\n  include JSONAPI::Serializer\n  has_one :note\nend\n",
        ),
        (
            "render json: RentalSerializer.represent(ROWS)",
            "class RentalSerializer < Grape::Entity\n  expose :customer\nend\n",
        ),
    ];
    for (writing_statement, serializer_text) in one_row_serializers {
        let serializer_files = [("app/serializers/rental_serializer.rb", serializer_text)];
        let query_lines = list_query_lines(writing_statement, SINGLE_ROW, &serializer_files);
        assert!(query_lines.is_empty(), "{serializer_text}: {query_lines:?}");

        // the same serializer runs a query for each row of a list
        let query_lines = list_query_lines(writing_statement, ROWS_WITHOUT_RELATIONS, &serializer_files);
        assert_eq!(query_lines.len(), 1, "{serializer_text}");
    }
}

#[test]
fn writes_every_row_of_a_table_through_a_serializer() {
    let serializer_text = "class RentalBlueprint < Blueprinter::Base\n  fields :id, :due_on\nend\n";
    let controller_text = "class RentalsController < ApplicationController
  def index
    render json: RentalBlueprint.render(Rental.all)
  end

  def recent
    render json: RentalBlueprint.render(Rental.limit(20))
  end
end
";
    let read_result = read_beside_models(&[
        (CONTROLLER_PATH, controller_text),
        ("app/blueprints/rental_blueprint.rb", serializer_text),
    ]);
    assert_eq!(
        find_check_lines(&list_checks(&read_result, CONTROLLER_PATH), "unboundedRead"),
        [3]
    );
}

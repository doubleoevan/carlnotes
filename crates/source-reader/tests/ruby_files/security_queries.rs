//! Tests which texts of a database query yield `rawQuery`.

use crate::projects::{
    CONTROLLER_PATH, assert_safe_statements, assert_unsafe_statements, find_check_lines, find_unsafe_statements,
    list_security_lines, read_kind_beside_models,
};
use crate::support::{list_checks, read_files};

#[test]
fn reports_the_texts_that_a_query_of_rails_takes_as_sql() {
    assert_unsafe_statements(
        "rawQuery",
        &[
            "Rental.where(\"number = '#{value}'\").limit(5)",
            "Rental.where([\"number = '#{value}'\"]).limit(5)",
            "Rental.where.not(\"number = '#{value}'\").limit(5)",
            "Rental.where(shop_id: 1).or(Rental.where(\"number = '#{value}'\")).limit(5)",
            "Rental.where(shop_id: 1).and(Rental.where(\"number = '#{value}'\")).limit(5)",
            "Rental.where(shop_id: 1).rewhere(\"number = '#{value}'\").limit(5)",
            "Rental.where(shop_id: 1).merge(Rental.where(\"number = '#{value}'\")).limit(5)",
            "Rental.find_by(\"number = '#{value}'\")",
            "Rental.find_by!(\"number = '#{value}'\")",
            "Rental.find_sole_by(\"number = '#{value}'\")",
            "Rental.find_or_create_by(\"number = '#{value}'\")",
            "Rental.find_or_create_by!(\"number = '#{value}'\")",
            "Rental.find_or_initialize_by(\"number = '#{value}'\")",
            "Rental.delete_by(\"number = '#{value}'\")",
            "Rental.destroy_by(\"number = '#{value}'\")",
            "Rental.exists?([\"number = '#{value}'\"])",
            "Rental.select(\"id, #{value}\").limit(5)",
            "Rental.select(:id, \"#{value} AS title\").limit(5)",
            "Rental.where(shop_id: 1).reselect(\"id, #{value}\").limit(5)",
            "Rental.group(\"#{value}\").count",
            "Rental.group(:shop_id).having(\"count(*) > #{value}\").count",
            "Rental.joins(\"JOIN shops ON shops.name = '#{value}'\").limit(5)",
            "Rental.from(\"rentals AS #{value}\").limit(5)",
            "Rental.where(shop_id: 1).lock(\"FOR #{value}\").first",
        ],
    );
}

#[test]
fn reports_the_texts_of_sums_and_changes() {
    assert_unsafe_statements(
        "rawQuery",
        &[
            "Rental.count(\"#{value}\")",
            "Rental.sum(\"#{value}\")",
            "Rental.average(\"#{value}\")",
            "Rental.minimum(\"#{value}\")",
            "Rental.maximum(\"#{value}\")",
            "Rental.async_count(\"#{value}\")",
            "Rental.async_sum(\"#{value}\")",
            "Rental.calculate(:sum, \"#{value}\")",
            "Rental.update_all(\"number = '#{value}'\")",
            "Rental.upsert_all(rows, on_duplicate: Arel.sql(value))",
            "Rental.find_by_sql(\"SELECT * FROM rentals WHERE number = '#{value}'\")",
            "Rental.count_by_sql(\"SELECT count(*) FROM rentals WHERE number = '#{value}'\")",
            "Rental.connection.execute(\"DELETE FROM rentals WHERE number = '#{value}'\")",
            "Rental.connection.exec_query(\"SELECT * FROM rentals WHERE number = '#{value}'\")",
            "Rental.connection.select_all(\"SELECT * FROM rentals WHERE number = '#{value}'\")",
            "Rental.connection.select_value(\"SELECT id FROM rentals WHERE number = '#{value}'\")",
            "Rental.connection.insert(\"INSERT INTO rentals (number) VALUES ('#{value}')\")",
            "Rental.connection.update(\"UPDATE rentals SET number = '#{value}'\")",
            "Rental.connection.delete(\"DELETE FROM rentals WHERE number = '#{value}'\")",
            "Rental.order(Arel.sql(value)).limit(5)",
            "Rental.pluck(Arel.sql(\"upper(#{value})\"))",
            "Rental.order(Arel::Nodes::SqlLiteral.new(value)).limit(5)",
        ],
    );
}

#[test]
fn passes_over_values_that_a_query_binds_or_quotes() {
    assert_safe_statements(
        "rawQuery",
        &[
            "Rental.where(number: value).limit(5)",
            "Rental.where(\"number = ?\", value).limit(5)",
            "Rental.where(\"number = :number\", number: value).limit(5)",
            "Rental.where([\"number = ?\", value]).limit(5)",
            "Rental.where(Rental.arel_table[:number].eq(value)).limit(5)",
            "Rental.where(\"#{Rental.table_name}.id = ?\", value).limit(5)",
            "Rental.find(value)",
            "Rental.find_by(number: value)",
            "Rental.find_or_create_by(number: value)",
            "Rental.find_by_number(value)",
            "Rental.exists?(value)",
            "Rental.includes(value).limit(5)",
            "Rental.left_joins(value).limit(5)",
            "Rental.joins(value.to_sym).limit(5)",
            "Rental.joins(:\"#{value}_notes\").limit(5)",
            "Rental.select(:id, :\"#{value}\").limit(5)",
            "Rental.limit(value)",
            "Rental.limit(5).offset(value)",
            "Rental.annotate(value).limit(5)",
            "Rental.optimizer_hints(value).limit(5)",
            "Rental.update_all(number: value)",
            "Rental.update_all([\"number = ?\", value])",
            "Rental.insert_all([{ number: value }])",
            "Rental.find_by_sql([\"SELECT * FROM rentals WHERE number = ?\", value])",
            "Rental.find_by_sql(Rental.sanitize_sql([\"number = ?\", value]))",
            "Rental.connection.exec_query(\"SELECT * FROM rentals WHERE number = $1\", \"Load\", [value])",
            "Rental.where(\"number = #{Rental.connection.quote(value)}\").limit(5)",
            "Rental.order(\"#{Rental.connection.quote_column_name(value)} DESC\").limit(5)",
            "Rental.from(Rental.connection.quote_table_name(value)).limit(5)",
            "Rental.where(\"id = #{value.to_i}\").limit(5)",
        ],
    );
}

#[test]
fn counts_a_half_escape_as_none() {
    let tested_statements = [
        "Rental.where(\"number LIKE '%#{Rental.sanitize_sql_like(value)}%'\").limit(5)",
        "Rental.where(\"cents = %s\", value).limit(5)",
        "Rental.where(\"number = '%s'\", value).limit(5)",
        "Rental.where(status: [%s(open), value]).limit(5)",
    ];
    assert_eq!(
        find_unsafe_statements("rawQuery", "params[:value]", &tested_statements),
        tested_statements[..2]
    );
}

#[test]
fn follows_a_text_that_grows_in_a_branch() {
    let controller_text = "\
class RentalsController < ApplicationController
  def index
    sql = \"SELECT * FROM rentals WHERE\"
    if params[:number]
      sql << \" number = '#{params[:number]}'\"
    else
      sql << \" shop_id = 5\"
    end
    Rental.find_by_sql(sql)
  end

  def search
    sql = \"SELECT * FROM rentals\"
    case params[:kind]
    when \"open\" then sql << \" WHERE number = '#{params[:number]}'\"
    when \"late\" then sql << \" WHERE late = 1\"
    end
    sql << \" ORDER BY id\"
    Rental.find_by_sql(sql)
  end

  def late
    sql = \"SELECT * FROM rentals\"
    add_shop(sql)
    sql << \" WHERE number = '#{params[:number]}'\"
    Rental.find_by_sql(sql)
  end

  def open
    sql = \"SELECT * FROM rentals\"
    params[:late] ? sql << \" WHERE late = 1\" : sql << \" WHERE late = 0\"
    sql << \" ORDER BY id\"
    Rental.find_by_sql(sql)
  end

  def add_shop(sql)
    sql << \" JOIN shops ON shops.id = rentals.shop_id\"
  end
end
";

    // expect none for `open`, which adds only fixed texts
    let found_lines = list_security_lines(CONTROLLER_PATH, controller_text, "rawQuery");
    assert_eq!(found_lines, [9, 19, 26]);
}

#[test]
fn asks_the_release_of_rails_for_a_sort_order() {
    let controller_text = "\
class RentalsController < ApplicationController
  def index
    Rental.order(params[:sort]).limit(5)
    Rental.where(shop_id: 1).reorder(params[:sort]).limit(5)
    Rental.pluck(params[:column])
    Rental.where(shop_id: 1).pick(:id, params[:column])
  end
end
";

    let list_raw_query_lines = |read_files: &[(&str, &str)]| {
        let read_result = read_kind_beside_models("security", read_files);
        find_check_lines(&list_checks(&read_result, CONTROLLER_PATH), "rawQuery")
    };

    // read the same code with an old release and with a new one
    let old_rails_files = [
        (CONTROLLER_PATH, controller_text),
        ("Gemfile", "gem \"rails\", \"~> 6.0.4\"\n"),
    ];
    assert_eq!(list_raw_query_lines(&old_rails_files), [3, 4, 5, 6]);
    assert_eq!(list_raw_query_lines(&[(CONTROLLER_PATH, controller_text)]), [0; 0]);
}

#[test]
fn reads_the_statements_of_sequel_and_of_the_drivers() {
    let store_text = "\
require \"sequel\"

DB = Sequel.connect(ENV.fetch(\"DATABASE_URL\"))

class RentalStore
  def find_all(number)
    DB[\"SELECT * FROM rentals WHERE number = '#{number}'\"].all
    DB.fetch(\"SELECT * FROM rentals WHERE number = '#{number}'\").all
    DB.run(\"DELETE FROM rentals WHERE number = '#{number}'\")
    DB.execute(\"DELETE FROM rentals WHERE number = '#{number}'\")
    DB[:rentals].with_sql(\"SELECT * FROM rentals WHERE number = '#{number}'\").all
    DB[:rentals].where(Sequel.lit(\"number = '#{number}'\")).limit(5).all
    DB[:rentals].order(Sequel.lit(number)).limit(5).all
    DB[\"SELECT * FROM rentals WHERE number = ?\", number].all
    DB[:rentals].where(number: number).limit(5).all
    DB[:rentals].where(Sequel.lit(\"number = ?\", number)).limit(5).all
    DB[:rentals].where { cents > number }.limit(5).all
    DB[:rentals].order(number.to_sym).limit(5).all
  end
end
";
    let driver_text = "\
class RentalReader
  def read_all(number)
    PG.connect(dbname: \"rentals\").exec(\"SELECT * FROM rentals WHERE number = '#{number}'\")
    PG.connect(dbname: \"rentals\").exec_params(\"SELECT * FROM rentals WHERE number = $1\", [number])
    Mysql2::Client.new(host: \"db\").query(\"SELECT * FROM rentals WHERE number = '#{number}'\")
    Mysql2::Client.new(host: \"db\").prepare(\"SELECT * FROM rentals WHERE number = ?\").execute(number)
    SQLite3::Database.new(\"rentals.db\").execute(\"SELECT * FROM rentals WHERE number = '#{number}'\")
    SQLite3::Database.new(\"rentals.db\").execute(\"SELECT * FROM rentals WHERE number = ?\", [number])
    SQLite3::Database.open(\"rentals.db\") { |database| database.execute(\"DROP TABLE #{number}\") }
  end
end
";
    let read_result = read_files(
        "security",
        &[
            (
                "Gemfile",
                "gem \"sequel\"\ngem \"pg\"\ngem \"mysql2\"\ngem \"sqlite3\"\n",
            ),
            ("lib/rental_store.rb", store_text),
            ("lib/rental_reader.rb", driver_text),
        ],
    );

    // the later statements bind the number
    let store_checks = list_checks(&read_result, "lib/rental_store.rb");
    assert_eq!(find_check_lines(&store_checks, "rawQuery"), [7, 8, 9, 10, 11, 12, 13]);
    let driver_checks = list_checks(&read_result, "lib/rental_reader.rb");
    assert_eq!(find_check_lines(&driver_checks, "rawQuery"), [3, 5, 7, 9]);
}

#[test]
fn passes_over_code_that_sets_up_a_database() {
    let table_text = "\
  def up(name)
    execute(\"CREATE TABLE #{name}\")
    Rental.where(\"number = '#{name}'\").delete_all
  end
end
";
    let migration_text = format!("class AddTable < ActiveRecord::Migration[8.0]\n{table_text}");
    let service_text = format!("class TableWriter\n{table_text}");
    let read_result = read_kind_beside_models(
        "security",
        &[
            ("db/migrate/20260101000000_add_table.rb", &migration_text),
            ("app/services/table_writer.rb", &service_text),
        ],
    );
    let migration_checks = list_checks(&read_result, "db/migrate/20260101000000_add_table.rb");
    assert_eq!(migration_checks, [""; 0]);
    let service_checks = list_checks(&read_result, "app/services/table_writer.rb");
    assert_eq!(find_check_lines(&service_checks, "rawQuery"), [4]);
}

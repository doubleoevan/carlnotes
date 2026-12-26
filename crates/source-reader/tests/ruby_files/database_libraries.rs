//! Checks the queries of Sequel, Mongoid, ROM and the clients of PostgreSQL, MySQL, SQLite and Redis.

use crate::projects::find_check_lines;
use crate::support::{list_checks, read_files};

/// Declares the models of Sequel and its connection.
const SEQUEL_MODELS: &str = "require \"sequel\"

DB = Sequel.connect(ENV.fetch(\"DATABASE_URL\"))

class Album < Sequel::Model
  many_to_one :artist
  one_to_many :tracks
end

class Track < Sequel::Model(:tracks)
  many_to_one :album
end
";

/// Declares the documents of Mongoid.
const MONGOID_MODELS: &str = "class Ship
  include Mongoid::Document
  belongs_to :harbor
  has_many :voyages
  embeds_many :cabins
end

class Harbor
  include Mongoid::Document
end

class Voyage
  include Mongoid::Document
  belongs_to :ship
end

class Cabin
  include Mongoid::Document
  embedded_in :ship
end
";

/// Declares a relation and a repository of ROM.
const ROM_CLASSES: &str = "class Rentals < ROM::Relation[:sql]
  schema(:rentals, infer: true) do
    associations { belongs_to :customer }
  end

  def late
    where(late: true)
  end
end

class RentalRepository < ROM::Repository[:rentals]
  commands :create, update: :by_pk, delete: :by_pk

  def all
    rentals.to_a
  end

  def page(number)
    rentals.limit(20).offset(number * 20).to_a
  end

  def with_customers
    rentals.combine(:customer).limit(20).to_a
  end

  def find_each_of(numbers)
    numbers.map { |number| rentals.by_pk(number).one }
  end

  def late_ones
    rentals.late.to_a
  end

  def create_each(rows)
    rows.each { |row| create(row) }
  end
end
";

/// Reads one file beside others and lists the lines of `loopQuery` and of `unboundedRead`.
fn find_query_lines(other_file: (&str, &str), source_text: &str) -> [Vec<usize>; 2] {
    let source_path = "lib/report.rb";
    let read_result = read_files("performance", &[other_file, (source_path, source_text)]);
    let found_checks = list_checks(&read_result, source_path);
    ["loopQuery", "unboundedRead"].map(|check_name| find_check_lines(&found_checks, check_name))
}

#[test]
fn reads_the_queries_of_sequel() {
    let source_text = "class AlbumReport
  def rows
    Album.all.map { |album| album.name }
    Album.where(old: true).order(:name).to_a
    DB[:tracks].where(old: true).each { |row| puts row }
    Album.dataset.all
    Album.limit(50).all
    Album.where(id: [1, 2]).all
    DB[:tracks].first
    Album.count
    Album.paged_each { |album| puts album.name }
  end

  def loops(numbers)
    Album.limit(50).all.map { |album| album.artist.name }
    Album.eager(:artist).limit(50).all.map { |album| album.artist.name }
    Album.eager_graph(:artist).limit(50).all.map { |album| album.artist.name }
    numbers.map { |number| DB[:tracks].where(album_id: number).count }
    numbers.map { |number| Album[number] }
    numbers.each { |number| DB[:tracks].insert(number: number) }
    Album.limit(50).each { |album| puts album.tracks_dataset.count }
    Album.limit(50).each { |album| puts album.tracks.length }
    Album.limit(50).each { |album| album.add_track(name: \"A\") }
    Track.limit(50).each { |track| puts track.album.name }
    DB[:tracks].multi_insert(numbers.map { |number| { number: number } })
  end
end
";
    let [loop_lines, read_lines] = find_query_lines(("lib/models.rb", SEQUEL_MODELS), source_text);
    assert_eq!(read_lines, [3, 4, 5, 6]);
    assert_eq!(loop_lines, [15, 18, 19, 20, 21, 22, 24]);
}

#[test]
fn takes_a_join_of_sequel_as_no_path() {
    let source_text = "class AlbumReport
  def rows(table_name)
    DB[:tracks].join(table_name, id: :album_id).all
    DB[:tracks].join(table_name, { id: :album_id }).all
    DB[:tracks].join(table_name) { |album| { id: album } }.all
  end
end
";
    let [_, read_lines] = find_query_lines(("lib/models.rb", SEQUEL_MODELS), source_text);
    assert_eq!(read_lines, [3, 4, 5]);
}

#[test]
fn reads_the_queries_of_mongoid() {
    let source_text = "class ShipReport
  def rows
    Ship.where(old: true).each { |ship| puts ship.name }
    Ship.all.to_a
    Ship.limit(20).each { |ship| puts ship.name }
    Ship.where(old: true).first
    Ship.where(old: true).count
  end

  def loops(numbers)
    Ship.limit(50).each { |ship| puts ship.harbor.name }
    Ship.limit(50).each { |ship| puts ship.voyages.count }
    Ship.limit(50).each { |ship| puts ship.cabins.length }
    Ship.limit(50).each { |ship| ship.cabins.each { |cabin| puts cabin.name } }
    Ship.includes(:harbor).limit(50).each { |ship| puts ship.harbor.name }
    numbers.each { |number| Ship.find_by(number: number) }
    numbers.each { |number| Ship.create!(number: number) }
    Ship.limit(50).each { |ship| ship.set(old: true) }
  end
end
";
    let [loop_lines, read_lines] = find_query_lines(("app/models/ships.rb", MONGOID_MODELS), source_text);
    assert_eq!(read_lines, [3, 4]);
    assert_eq!(loop_lines, [11, 12, 16, 17, 18]);
}

#[test]
fn reads_the_queries_of_rom() {
    let source_path = "lib/rentals.rb";
    let read_result = read_files("performance", &[(source_path, ROM_CLASSES)]);
    let found_checks = list_checks(&read_result, source_path);
    assert_eq!(find_check_lines(&found_checks, "unboundedRead"), [15, 31]);
    assert_eq!(find_check_lines(&found_checks, "loopQuery"), [27, 35]);
}

#[test]
fn reads_the_texts_of_the_database_clients() {
    let source_text = "class SongReport
  def initialize
    @postgres = PG.connect(ENV.fetch(\"DATABASE_URL\"))
    @mysql = Mysql2::Client.new(host: \"localhost\")
    @sqlite = SQLite3::Database.new(\"songs.db\")
  end

  def rows
    @postgres.exec(\"select * from songs\")
    @mysql.query(\"select * from songs\")
    @sqlite.execute(\"select * from songs\")
    @postgres.exec(\"select * from songs limit 5\")
    @mysql.query(\"select * from songs limit 5\")
    @sqlite.execute(\"select * from songs limit 5\")
    @sqlite.get_first_row(\"select * from songs where id = 4\")
  end

  def loops(numbers)
    numbers.map { |number| @postgres.exec_params(\"select * from songs where id = $1\", [number]).first }
    numbers.map { |number| @mysql.prepare(\"select * from songs where id = ?\").execute(number).first }
    numbers.each { |number| @sqlite.execute(\"update songs set old = 1 where id = ?\", [number]) }
    numbers.each { |number| @sqlite.get_first_value(\"select name from songs where id = ?\", number) }
    numbers.each { |number| @postgres.escape(number) }
  end
end
";
    let [loop_lines, read_lines] = find_query_lines(("Gemfile", "gem \"pg\"\n"), source_text);
    assert_eq!(read_lines, [9, 10, 11]);
    assert_eq!(loop_lines, [19, 20, 21, 22]);
}

#[test]
fn reads_the_calls_of_redis() {
    let source_text = "class SongCache
  def initialize
    @redis = Redis.new
  end

  def loops(numbers)
    numbers.map { |number| @redis.get(\"song:#{number}\") }
    numbers.each { |number| @redis.set(\"song:#{number}\", 1) }
    @redis.mget(*numbers)
    @redis.pipelined { |pipeline| numbers.each { |number| pipeline.get(\"song:#{number}\") } }
    @redis.multi { |transaction| numbers.each { |number| transaction.del(\"song:#{number}\") } }
  end
end
";
    let [loop_lines, read_lines] = find_query_lines(("Gemfile", "gem \"redis\"\n"), source_text);
    assert!(read_lines.is_empty(), "{read_lines:?}");
    assert_eq!(loop_lines, [7, 8]);
}

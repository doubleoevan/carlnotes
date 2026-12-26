//! Tests which paths yield `fileSystemPath` and which addresses yield `requestUrl`.

use crate::projects::{SERVICE_PATH, assert_safe_statements, assert_unsafe_statements, list_security_lines};

#[test]
fn reports_a_path_that_the_request_names() {
    assert_unsafe_statements(
        "fileSystemPath",
        &[
            "File.read(\"exports/#{value}\")",
            "File.read(File.join(\"exports\", value))",
            "File.open(File.expand_path(value, \"exports\"))",
            "File.write(\"exports/#{value}\", \"text\")",
            "File.delete(\"exports/#{value}\")",
            "File.readlines(\"exports/#{value}\")",
            "IO.binread(\"exports/#{value}\")",
            "Pathname.new(\"exports\").join(value).read",
            "Rails.root.join(\"exports\", value).read",
            "(Rails.root / \"exports\" / value).read",
            "Rails.root.join(\"exports\", value).open { |file| file.gets }",
            "Rails.root.join(\"exports\", value).delete",
            "Rails.root.join(\"exports\", value).unlink",
            "Rails.root.join(\"exports\", \"small.csv\").rename(\"exports/#{value}\")",
            "Rails.root.glob(\"exports/#{value}/*\")",
            "(Rails.root + value).read",
            "File.read(Rails.root.join(\"exports\", value))",
            "Dir.glob(\"exports/#{value}/*\")",
            "Dir.glob(\"*\", base: \"exports/#{value}\")",
            "Dir[\"exports/#{value}/*\"]",
            "Dir.children(\"exports/#{value}\")",
            "FileUtils.rm_rf(\"exports/#{value}\")",
            "FileUtils.cp(\"small.png\", \"exports/#{value}\")",
            "FileUtils.mkdir_p(\"exports/#{value}\")",
            "CSV.read(\"exports/#{value}\")",
            "YAML.load_file(\"exports/#{value}\")",
            "YAML.parse_file(\"exports/#{value}\")",
            "send_file value",
            "send_file(\"exports/#{value}\")",
            "render file: value",
        ],
    );
}

#[test]
fn passes_over_a_path_that_stays_in_its_folder() {
    assert_safe_statements(
        "fileSystemPath",
        &[
            "File.read(\"exports/#{File.basename(value)}\")",
            "File.read(Rails.root.join(\"exports\", File.basename(value)))",
            "File.read(\"exports/#{value.to_i}.csv\")",
            "File.read(\"exports/#{value.parameterize}.csv\")",
            "File.read(\"exports/#{value.gsub(/[^a-z0-9]/i, \"\")}.csv\")",
            "File.read(\"exports/#{value[/\\d+/]}.csv\")",
            "File.read(\"exports/#{value.slice(/[a-z]+/)}.csv\")",
            "File.read(\"exports/#{Digest::SHA256.hexdigest(value)}\")",
            "File.write(value.tempfile, \"text\")",
            "File.read(value.path)",
            "File.read(Rails.root.join(\"exports\", \"small.csv\"))",
            "Rails.root.join(\"exports\", value).to_s",
            "Rails.root.join(\"exports\", \"small.csv\").delete",
            "Rails.root.glob(\"exports/*.csv\")",
            "\"exports/#{value}\".delete(\"/\")",
            "\"exports/#{value}\".each_line.count",
            "render plain: value",
        ],
    );
}

#[test]
fn takes_the_name_of_an_upload_from_the_visitor() {
    assert_unsafe_statements(
        "fileSystemPath",
        &[
            "File.write(\"uploads/#{value.original_filename}\", value)",
            "File.write(Rails.root.join(\"uploads\", value.original_filename), value)",
        ],
    );
}

#[test]
fn trusts_a_whole_path_of_a_caller_but_no_name_in_a_folder() {
    let service_text = "\
class RentalReport
  def write(rental, folder, name)
    File.write(folder, \"text\")
    File.read(\"#{folder}/report.csv\")
    File.read(\"exports/#{name}\")
    File.read(rental.note.path_text)
  end
end
";
    assert_eq!(list_security_lines(SERVICE_PATH, service_text, "fileSystemPath"), [5]);
}

#[test]
fn goes_on_from_a_folder_that_a_constant_holds() {
    let service_text = "\
class RentalReport
  FOLDER = Rails.root.join(\"exports\")
  COPIES = FOLDER
  COLUMNS = %w[number total].freeze

  def write(name)
    File.read(FOLDER.join(name))
    FOLDER.join(name).read
    File.read(FOLDER / name)
    File.read(FOLDER.join(\"small.csv\"))
    File.read(FOLDER.join(File.basename(name)))
    File.read(COLUMNS.join(name))
    File.read(COPIES.join(name))
  end
end
";
    assert_eq!(
        list_security_lines(SERVICE_PATH, service_text, "fileSystemPath"),
        [7, 8, 9, 13]
    );
}

#[test]
fn keeps_a_path_and_an_address_that_a_method_got() {
    let service_text = "\
class RentalReport
  def write(name, host, number)
    path = \"exports/#{name}\"
    path += \".gz\" if number
    log_text(path)
    File.read(path)
    File.read(\"#{path}.old\")
    shop_url = \"https://#{host}/orders\"
    log_text(shop_url)
    Net::HTTP.get(URI(shop_url))
    order_url = \"https://api.example.com/orders/#{number}\"
    log_text(order_url)
    Net::HTTP.get(URI(order_url))
    Net::HTTP.get(URI(\"#{order_url}/bikes\"))
    small_path = \"exports/small.csv\"
    log_text(small_path)
    File.read(small_path)
    built_path = +\"exports/\"
    add_name(built_path, name)
    File.read(built_path)
  end

  def log_text(text) = Rails.logger.info(text)
  def add_name(path, name) = path << name
end
";
    assert_eq!(
        list_security_lines(SERVICE_PATH, service_text, "fileSystemPath"),
        [6, 7, 20]
    );
    assert_eq!(list_security_lines(SERVICE_PATH, service_text, "requestUrl"), [10]);
}

#[test]
fn reports_an_address_that_the_request_names() {
    assert_unsafe_statements(
        "requestUrl",
        &[
            "Net::HTTP.get(URI(value))",
            "Net::HTTP.get(URI.parse(value))",
            "Net::HTTP.get_response(URI(\"https://#{value}/orders\"))",
            "Net::HTTP.post(URI(value), \"text\")",
            "Net::HTTP.start(value, 443) { |http| http.get(\"/orders\") }",
            "Net::HTTP.new(URI(value).host).get(\"/orders\")",
            "Faraday.get(value)",
            "Faraday.new(url: value)",
            "HTTParty.get(value)",
            "HTTParty.post(value, body: \"text\")",
            "RestClient.get(value)",
            "RestClient::Request.execute(method: :get, url: value)",
            "Typhoeus.get(value)",
            "Excon.get(value)",
            "HTTP.get(value)",
            "HTTP.follow.get(value)",
            "HTTPX.get(value)",
            "URI.open(value)",
            "URI(value).open",
            "address = URI.join(value, \"orders\"); address.open",
            "Down.download(value)",
            "HTTPClient.get_content(value)",
            "HTTPClient.new.get(value)",
            "FastImage.size(value)",
            "Mechanize.new.get(value)",
            "MiniMagick::Image.open(value)",
            "Grover.new(value).to_pdf",
            "PDFKit.new(value).to_pdf",
            "WickedPdf.new.pdf_from_url(value)",
            "TCPSocket.new(value, 80)",
        ],
    );
}

#[test]
fn passes_over_an_address_with_a_known_host() {
    assert_safe_statements(
        "requestUrl",
        &[
            "Net::HTTP.get(URI(\"https://api.example.com/orders?number=#{value}\"))",
            "Net::HTTP.get(URI(\"https://api.example.com/orders/#{value}\"))",
            "Faraday.get(\"https://api.example.com/orders\", number: value)",
            "Faraday.new(url: \"https://api.example.com\").get(\"/orders/#{value}\")",
            "HTTParty.get(\"https://api.example.com/orders/#{value}\")",
            "Net::HTTP.get(URI(\"#{Rails.configuration.orders_host}/orders/#{value}\"))",
            "Net::HTTP.get(URI(\"#{ENV.fetch(\"ORDERS_URL\")}/orders/#{value}\"))",
            "Net::HTTP.get(URI(rentals_url))",
            "address = URI.join(\"https://api.example.com/\", \"orders\"); address.open",
            "Grover.new(render_to_string(:show)).to_pdf",
            "MiniMagick::Image.open(params[:image].path)",
            "MiniMagick::Image.open(params[:image].tempfile)",
        ],
    );
}

#[test]
fn trusts_the_settings_of_an_object_and_no_row() {
    let client_text = "\
class OrderClient
  attr_reader :base_url

  def initialize(base_url)
    @base_url = base_url
  end

  def read(shop, number, path)
    Net::HTTP.get(URI(\"#{base_url}/orders\"))
    Net::HTTP.get(URI(\"#{@base_url}/orders\"))
    Net::HTTP.get(URI(\"#{settings.fetch(:orders_url)}/orders\"))
    Net::HTTP.get(URI(\"#{settings.fetch(number)}/orders\"))
    Net::HTTP.get(URI(\"#{Shop.find(number).address}/orders\"))
    Net::HTTP.get(URI(path))
  end
end
";
    let client_path = "app/services/order_client.rb";
    assert_eq!(
        list_security_lines(client_path, client_text, "requestUrl"),
        [12, 13, 14]
    );
}

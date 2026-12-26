namespace :invoices do
  desc "Writes every paid invoice to the archive"
  task archive: :environment do
    File.open("storage/invoices.csv", "w") { |archive_file| InvoiceExport.new.write_archive(archive_file) }
  end
end

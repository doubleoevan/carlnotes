class ExportsController < ApplicationController
  before_action :require_staff

  def invoices
    send_data InvoiceExport.new.write_paid_invoices, filename: "invoices.csv"
  end

  def invoice_page
    send_data InvoiceExport.new.write_paid_page(params[:after_id].to_i), filename: "invoices.csv"
  end
end

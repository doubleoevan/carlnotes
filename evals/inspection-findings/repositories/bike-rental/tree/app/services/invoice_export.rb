# Writes invoices as CSV for the finance team.
class InvoiceExport
  PAGE_INVOICES = 1_000

  # Writes every paid invoice.
  def write_paid_invoices
    to_csv(Invoice.paid.order(:id).to_a)
  end

  # Writes the next page of the paid invoices after an invoice's number.
  def write_paid_page(after_id)
    to_csv(Invoice.paid.where(id: after_id.succ..).order(:id).limit(PAGE_INVOICES))
  end

  # Writes every paid invoice to a file, a thousand at a time.
  def write_archive(archive_file)
    Invoice.paid.find_each(batch_size: PAGE_INVOICES) { |invoice| archive_file.write(to_line(invoice)) }
  end

  private

  def to_csv(invoices)
    invoices.map { |invoice| to_line(invoice) }.join
  end

  def to_line(invoice)
    [invoice.id, invoice.total_cents, invoice.issued_on].to_csv
  end
end

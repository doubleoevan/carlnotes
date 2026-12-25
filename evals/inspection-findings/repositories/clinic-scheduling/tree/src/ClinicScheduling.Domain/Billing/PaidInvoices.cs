using Microsoft.EntityFrameworkCore;

namespace ClinicScheduling.Domain.Billing;

public static class PaidInvoices
{
    private const int PageRows = 1000;

    /// <summary>Lists every paid invoice.</summary>
    public static Task<List<Invoice>> ListPaidAsync(
        this DbSet<Invoice> invoices, CancellationToken cancellationToken)
    {
        return invoices
            .Where(invoice => invoice.IsPaid)
            .OrderBy(invoice => invoice.Id)
            .ToListAsync(cancellationToken);
    }

    /// <summary>Lists the next page of the paid invoices after an invoice's number.</summary>
    public static Task<List<Invoice>> ListPaidAfterAsync(
        this DbSet<Invoice> invoices, int afterId, CancellationToken cancellationToken)
    {
        return invoices
            .Where(invoice => invoice.IsPaid && invoice.Id > afterId)
            .OrderBy(invoice => invoice.Id)
            .Take(PageRows)
            .ToListAsync(cancellationToken);
    }
}

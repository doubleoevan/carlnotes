using ClinicScheduling.Domain.Billing;
using Microsoft.EntityFrameworkCore;

namespace ClinicScheduling.Domain;

public partial class ClinicDbContext
{
    public DbSet<Invoice> Invoices => Set<Invoice>();

    private static void AddBillingIndexes(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Invoice>().HasIndex(invoice => new { invoice.IsPaid, invoice.Id });
    }
}

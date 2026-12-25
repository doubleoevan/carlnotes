using System.Text;

namespace ClinicScheduling.Api.Services;

public static class InvoiceCsv
{
    /// <summary>Writes one line of a CSV file for each invoice.</summary>
    public static string Write(List<Invoice> invoices)
    {
        var csv = new StringBuilder("number,cents,date\n");
        foreach (var invoice in invoices)
        {
            csv.Append($"{invoice.Id},{invoice.TotalCents},{invoice.IssuedOn:yyyy-MM-dd}\n");
        }

        return csv.ToString();
    }
}

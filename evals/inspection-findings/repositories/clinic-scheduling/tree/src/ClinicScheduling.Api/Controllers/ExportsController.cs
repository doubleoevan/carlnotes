using ClinicScheduling.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

[ApiController]
[Authorize(Roles = "finance")]
[Route("api/exports/invoices")]
public class ExportsController(ClinicDbContext clinicDb) : ControllerBase
{
    [HttpGet]
    public async Task<ContentResult> ExportPaid(CancellationToken cancellationToken)
    {
        var invoices = await clinicDb.Invoices.ListPaidAsync(cancellationToken);
        return Content(InvoiceCsv.Write(invoices), "text/csv");
    }

    [HttpGet("after/{afterId:int}")]
    public async Task<ContentResult> ExportPaidPage(int afterId, CancellationToken cancellationToken)
    {
        var invoices = await clinicDb.Invoices.ListPaidAfterAsync(afterId, cancellationToken);
        return Content(InvoiceCsv.Write(invoices), "text/csv");
    }
}

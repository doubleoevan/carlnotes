using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/documents")]
public class DocumentsController : ControllerBase
{
    private const string DocumentFolder = "/srv/clinic/documents";

    [HttpGet]
    public PhysicalFileResult Download([FromQuery] string fileName)
    {
        return PhysicalFile(Path.Combine(DocumentFolder, fileName), "application/pdf");
    }

    [HttpGet("consent-form")]
    public PhysicalFileResult DownloadConsentForm()
    {
        return PhysicalFile("/srv/clinic/forms/consent.pdf", "application/pdf");
    }
}

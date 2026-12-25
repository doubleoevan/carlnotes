using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/travel")]
public class TravelController(IHttpClientFactory httpClientFactory) : ControllerBase
{
    [HttpGet("drive")]
    public ContentResult EstimateDrive([FromQuery] string postcode, [FromQuery] int clinicId)
    {
        using var httpClient = new HttpClient { BaseAddress = new Uri("https://routes.example.com/") };
        var estimatePath = $"estimates/drive?from={Uri.EscapeDataString(postcode)}&clinic={clinicId}";
        var estimate = httpClient.GetStringAsync(estimatePath).GetAwaiter().GetResult();
        return Content(estimate, "application/json");
    }

    [HttpGet("transit")]
    public async Task<ContentResult> EstimateTransit(
        [FromQuery] string postcode, [FromQuery] int clinicId, CancellationToken cancellationToken)
    {
        var httpClient = httpClientFactory.CreateClient("routes");
        var estimatePath = $"estimates/transit?from={Uri.EscapeDataString(postcode)}&clinic={clinicId}";
        var estimate = await httpClient.GetStringAsync(estimatePath, cancellationToken);
        return Content(estimate, "application/json");
    }
}

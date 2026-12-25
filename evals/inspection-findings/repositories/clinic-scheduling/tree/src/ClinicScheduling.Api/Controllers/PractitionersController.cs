using ClinicScheduling.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/practitioners")]
public class PractitionersController(CalendarFeeds calendarFeeds, LetterPrinter letterPrinter) : ControllerBase
{
    [HttpGet("calendar")]
    public Task<string> ReadCalendar([FromQuery] string calendarUrl, CancellationToken cancellationToken)
    {
        return calendarFeeds.ReadCalendarAsync(calendarUrl, cancellationToken);
    }

    [HttpGet("trainings")]
    public Task<string> ReadTrainings(CancellationToken cancellationToken)
    {
        return calendarFeeds.ReadTrainingsAsync(cancellationToken);
    }

    [HttpPost("letters/{letterId:int}/print")]
    public async Task<IActionResult> PrintLetter(
        int letterId, [FromQuery] string printerName, CancellationToken cancellationToken)
    {
        if (!await letterPrinter.IsRunningAsync(cancellationToken))
        {
            return Problem("The print service is not running.");
        }

        await letterPrinter.PrintAsync(printerName, letterId, cancellationToken);
        return NoContent();
    }
}

using ClinicScheduling.Api.Services;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

public partial class AppointmentsController
{
    [HttpGet("cover")]
    public ActionResult<Cover> CheckCover([FromQuery] string insuranceNumber)
    {
        var cover = coverClient.ReadCoverAsync(insuranceNumber).Result;
        return cover is null ? NotFound() : Ok(cover);
    }
}

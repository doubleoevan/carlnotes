using ClinicScheduling.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/patients")]
public class PatientsController(PatientSearch patientSearch) : ControllerBase
{
    [HttpGet("by-name")]
    public Task<List<PatientMatch>> FindByName([FromQuery] string name, CancellationToken cancellationToken)
    {
        return patientSearch.FindByNameAsync(name, cancellationToken);
    }

    [HttpGet("by-phone")]
    public Task<List<PatientMatch>> FindByPhone([FromQuery] string phone, CancellationToken cancellationToken)
    {
        return patientSearch.FindByPhoneAsync(phone, cancellationToken);
    }
}

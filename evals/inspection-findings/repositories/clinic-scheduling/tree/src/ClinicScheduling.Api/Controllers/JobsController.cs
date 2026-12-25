using ClinicScheduling.Api.Jobs;
using Hangfire;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/jobs")]
public class JobsController(IBackgroundJobClient jobs) : ControllerBase
{
    [HttpPost("reminders")]
    public AcceptedResult SendReminders(int[] appointmentIds)
    {
        jobs.Enqueue<ReminderJob>(job => job.SendRemindersAsync(appointmentIds, CancellationToken.None));
        return Accepted();
    }

    [HttpPost("closures")]
    public AcceptedResult SendClosures(int[] appointmentIds)
    {
        jobs.Enqueue<ReminderJob>(job => job.SendClosuresAsync(appointmentIds, CancellationToken.None));
        return Accepted();
    }

    [HttpPost("visit-notes/{visitNoteId:int}/summary")]
    public AcceptedResult SummarizeVisit(int visitNoteId)
    {
        jobs.Enqueue<SummaryJob>(job => job.SummarizeVisitAsync(visitNoteId, CancellationToken.None));
        return Accepted();
    }

    [HttpPost("referrals/{referralId:int}/summary")]
    public AcceptedResult SummarizeReferral(int referralId)
    {
        jobs.Enqueue<SummaryJob>(job => job.SummarizeReferralAsync(referralId, CancellationToken.None));
        return Accepted();
    }
}

using ClinicScheduling.Api.Services;
using Hangfire;

namespace ClinicScheduling.Api.Jobs;

[AutomaticRetry(Attempts = 2)]
[Queue(JobQueues.Summaries)]
public class SummaryJob(ClinicDbContext clinicDb, VisitSummaries visitSummaries)
{
    /// <summary>Saves the summary of one visit note.</summary>
    public async Task SummarizeVisitAsync(int visitNoteId, CancellationToken cancellationToken)
    {
        var visitNote = await clinicDb.VisitNotes.SingleAsync(note => note.Id == visitNoteId, cancellationToken);
        visitNote.Summary = await visitSummaries.SummarizeVisitAsync(visitNote, cancellationToken);
        await clinicDb.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Saves the summary of one referral.</summary>
    public async Task SummarizeReferralAsync(int referralId, CancellationToken cancellationToken)
    {
        var referral = await clinicDb.Referrals.SingleAsync(row => row.Id == referralId, cancellationToken);
        referral.Summary = await visitSummaries.SummarizeReferralAsync(referral, cancellationToken);
        await clinicDb.SaveChangesAsync(cancellationToken);
    }
}

using ClinicScheduling.Api.Services;
using Hangfire;

namespace ClinicScheduling.Api.Jobs;

[Queue(JobQueues.Reminders)]
public class ReminderJob(ClinicDbContext clinicDb, ReminderSender reminderSender)
{
    /// <summary>Reminds the patients of the given appointments.</summary>
    public async Task SendRemindersAsync(int[] appointmentIds, CancellationToken cancellationToken)
    {
        var recipients = await ListRecipientsAsync(appointmentIds, cancellationToken);
        await reminderSender.SendRemindersAsync(recipients, cancellationToken);
    }

    /// <summary>Tells the patients of the given appointments that the clinic is closed.</summary>
    public async Task SendClosuresAsync(int[] appointmentIds, CancellationToken cancellationToken)
    {
        var recipients = await ListRecipientsAsync(appointmentIds, cancellationToken);
        await reminderSender.SendClosuresAsync(recipients, cancellationToken);
    }

    private Task<List<Recipient>> ListRecipientsAsync(int[] appointmentIds, CancellationToken cancellationToken)
    {
        return clinicDb.Appointments
            .Where(appointment => appointmentIds.Contains(appointment.Id))
            .Take(appointmentIds.Length)
            .Select(appointment => new Recipient(appointment.Patient.Phone, appointment.StartsAt))
            .ToListAsync(cancellationToken);
    }
}

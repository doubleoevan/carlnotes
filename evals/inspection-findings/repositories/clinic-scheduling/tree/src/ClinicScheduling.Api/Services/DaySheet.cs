namespace ClinicScheduling.Api.Services;

public record DaySheetRow(DateTime StartsAt, string Name);

public class DaySheet(AppointmentQueries appointmentQueries)
{
    /// <summary>Builds one row for each patient whom a practitioner sees on a day.</summary>
    public async Task<List<DaySheetRow>> BuildPatientRowsAsync(
        int practitionerId, DateOnly day, CancellationToken cancellationToken)
    {
        var appointments = await appointmentQueries.ListForPractitionerAsync(practitionerId, day, cancellationToken);
        var rows = new List<DaySheetRow>();
        foreach (var appointment in appointments)
        {
            rows.Add(new DaySheetRow(appointment.StartsAt, appointment.Patient.FullName));
        }

        return rows;
    }

    /// <summary>Builds one row for each practitioner who uses a room on a day.</summary>
    public async Task<List<DaySheetRow>> BuildRoomRowsAsync(
        int roomId, DateOnly day, CancellationToken cancellationToken)
    {
        var appointments = await appointmentQueries.ListForRoomAsync(roomId, day, cancellationToken);
        var rows = new List<DaySheetRow>();
        foreach (var appointment in appointments)
        {
            rows.Add(new DaySheetRow(appointment.StartsAt, appointment.Practitioner.FullName));
        }

        return rows;
    }
}

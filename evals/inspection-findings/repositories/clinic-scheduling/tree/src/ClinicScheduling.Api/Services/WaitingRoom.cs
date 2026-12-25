namespace ClinicScheduling.Api.Services;

public record WaitingRow(string Name, int WaitingCount);

public class WaitingRoom(ClinicDbContext clinicDb, AppointmentQueries appointmentQueries)
{
    private const int BoardRows = 100;

    /// <summary>Builds one row for each practitioner of a clinic with the number of patients who wait.</summary>
    public async Task<List<WaitingRow>> BuildPractitionerRowsAsync(int clinicId, CancellationToken cancellationToken)
    {
        var practitioners = await clinicDb.Practitioners
            .Where(practitioner => practitioner.ClinicId == clinicId)
            .OrderBy(practitioner => practitioner.FullName)
            .Take(BoardRows)
            .ToListAsync(cancellationToken);

        var rows = new List<WaitingRow>();
        foreach (var practitioner in practitioners)
        {
            var waitingCount = await appointmentQueries.CountWaitingAsync(practitioner.Id, cancellationToken);
            rows.Add(new WaitingRow(practitioner.FullName, waitingCount));
        }

        return rows;
    }

    /// <summary>Builds one row for each room of a clinic with the number of patients who wait.</summary>
    public Task<List<WaitingRow>> BuildRoomRowsAsync(int clinicId, CancellationToken cancellationToken)
    {
        return clinicDb.Rooms
            .Where(room => room.ClinicId == clinicId)
            .OrderBy(room => room.Name)
            .Take(BoardRows)
            .Select(room => new WaitingRow(
                room.Name,
                clinicDb.Appointments.Count(appointment =>
                    appointment.RoomId == room.Id && appointment.Status == AppointmentStatus.CheckedIn)))
            .ToListAsync(cancellationToken);
    }
}

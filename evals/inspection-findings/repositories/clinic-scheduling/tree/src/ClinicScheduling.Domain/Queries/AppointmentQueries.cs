using ClinicScheduling.Domain.Scheduling;
using Microsoft.EntityFrameworkCore;

namespace ClinicScheduling.Domain.Queries;

public class AppointmentQueries(ClinicDbContext clinicDb)
{
    private const int DayRows = 200;

    /// <summary>Lists the appointments of a practitioner's day.</summary>
    public Task<List<Appointment>> ListForPractitionerAsync(
        int practitionerId, DateOnly day, CancellationToken cancellationToken)
    {
        return AppointmentsOn(day)
            .Where(appointment => appointment.PractitionerId == practitionerId)
            .OrderBy(appointment => appointment.StartsAt)
            .Take(DayRows)
            .ToListAsync(cancellationToken);
    }

    /// <summary>Lists the appointments of a room's day with their practitioners.</summary>
    public Task<List<Appointment>> ListForRoomAsync(int roomId, DateOnly day, CancellationToken cancellationToken)
    {
        return AppointmentsOn(day)
            .Include(appointment => appointment.Practitioner)
            .Where(appointment => appointment.RoomId == roomId)
            .OrderBy(appointment => appointment.StartsAt)
            .Take(DayRows)
            .ToListAsync(cancellationToken);
    }

    /// <summary>Counts the patients who wait for a practitioner.</summary>
    public Task<int> CountWaitingAsync(int practitionerId, CancellationToken cancellationToken)
    {
        return clinicDb.Appointments
            .Where(appointment => appointment.PractitionerId == practitionerId)
            .CountAsync(appointment => appointment.Status == AppointmentStatus.CheckedIn, cancellationToken);
    }

    private IQueryable<Appointment> AppointmentsOn(DateOnly day)
    {
        var dayStart = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        return clinicDb.Appointments
            .Where(appointment => appointment.StartsAt >= dayStart && appointment.StartsAt < dayStart.AddDays(1));
    }
}

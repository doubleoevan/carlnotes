using ClinicScheduling.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicScheduling.Api.Controllers;

public record Booking(int PatientId, int PractitionerId, int RoomId, DateTime StartsAt, int FeeCents, bool IsInsured,
    bool IsChild, bool IsFollowUp);

[ApiController]
[Authorize]
[Route("api/appointments")]
public partial class AppointmentsController(
    ClinicDbContext clinicDb, CoverClient coverClient, DaySheet daySheet, HolidayCalendar holidayCalendar)
    : ControllerBase
{
    [HttpGet("practitioners/{practitionerId:int}")]
    public Task<List<DaySheetRow>> ListForPractitioner(
        int practitionerId, [FromQuery] DateOnly day, CancellationToken cancellationToken)
    {
        return daySheet.BuildPatientRowsAsync(practitionerId, day, cancellationToken);
    }

    [HttpGet("rooms/{roomId:int}")]
    public Task<List<DaySheetRow>> ListForRoom(
        int roomId, [FromQuery] DateOnly day, CancellationToken cancellationToken)
    {
        return daySheet.BuildRoomRowsAsync(roomId, day, cancellationToken);
    }

    [HttpPost]
    public async Task<ActionResult<int>> Book(Booking booking, CancellationToken cancellationToken)
    {
        if (!holidayCalendar.IsOpen(DateOnly.FromDateTime(booking.StartsAt)))
        {
            return Conflict("The clinic is closed on this day.");
        }

        var appointment = new Appointment
        {
            PatientId = booking.PatientId,
            PractitionerId = booking.PractitionerId,
            RoomId = booking.RoomId,
            StartsAt = booking.StartsAt,
            FeeCents = FeeCalculator.ToPatientShare(
                booking.FeeCents, booking.IsInsured, booking.IsChild, booking.IsFollowUp),
        };
        clinicDb.Appointments.Add(appointment);
        await clinicDb.SaveChangesAsync(cancellationToken);

        return appointment.Id;
    }
}

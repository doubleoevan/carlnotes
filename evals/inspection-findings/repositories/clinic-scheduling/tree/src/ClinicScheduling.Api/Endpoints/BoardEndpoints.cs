using ClinicScheduling.Api.Services;

namespace ClinicScheduling.Api.Endpoints;

public static class BoardEndpoints
{
    /// <summary>Maps the boards that the screens of a waiting room show.</summary>
    public static void MapBoards(this IEndpointRouteBuilder routes)
    {
        var boards = routes.MapGroup("/api/clinics/{clinicId:int}/boards").RequireAuthorization();

        boards.MapGet("/practitioners", (int clinicId, WaitingRoom waitingRoom, CancellationToken cancellationToken) =>
            waitingRoom.BuildPractitionerRowsAsync(clinicId, cancellationToken));
        boards.MapGet("/rooms", (int clinicId, WaitingRoom waitingRoom, CancellationToken cancellationToken) =>
            waitingRoom.BuildRoomRowsAsync(clinicId, cancellationToken));

        // a kiosk has no account, and a count names no patient
        routes.MapGet("/api/kiosk/practitioners/{practitionerId:int}/waiting", (
            int practitionerId, AppointmentQueries appointmentQueries, CancellationToken cancellationToken) =>
            appointmentQueries.CountWaitingAsync(practitionerId, cancellationToken)).AllowAnonymous();
    }
}

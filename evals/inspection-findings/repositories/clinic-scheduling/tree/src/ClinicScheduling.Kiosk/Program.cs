using ClinicScheduling.Domain.Queries;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddHttpClient<AppointmentQueries>(client =>
{
    client.BaseAddress = new Uri("https://clinics.example.com/api/kiosk/");
    client.Timeout = TimeSpan.FromSeconds(5);
});

var app = builder.Build();
app.MapGet("/{practitionerId:int}", async (
    int practitionerId, AppointmentQueries appointmentQueries, CancellationToken cancellationToken) =>
{
    var waitingCount = await appointmentQueries.CountWaitingAsync(practitionerId, cancellationToken);
    return $"Patients who wait: {waitingCount}";
});
app.Run();

using ClinicScheduling.Api.Services;

namespace ClinicScheduling.Api.Startup;

public static class HolidayStartup
{
    /// <summary>Reads the holidays of the year before the app takes its first request.</summary>
    public static void LoadHolidays(this WebApplication app)
    {
        var holidayCalendar = app.Services.GetRequiredService<HolidayCalendar>();
        holidayCalendar.LoadAsync(app.Lifetime.ApplicationStopping).GetAwaiter().GetResult();
    }
}

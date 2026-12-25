namespace ClinicScheduling.Api.Services;

public class CalendarFeeds(IHttpClientFactory httpClientFactory)
{
    /// <summary>Reads the private calendar that a practitioner shares by its address.</summary>
    public async Task<string> ReadCalendarAsync(string calendarUrl, CancellationToken cancellationToken)
    {
        return await httpClientFactory.CreateClient("calendars").GetStringAsync(calendarUrl, cancellationToken);
    }

    /// <summary>Reads the calendar of the group's trainings.</summary>
    public async Task<string> ReadTrainingsAsync(CancellationToken cancellationToken)
    {
        return await httpClientFactory.CreateClient("calendars")
            .GetStringAsync("https://trainings.example.com/calendar.ics", cancellationToken);
    }
}

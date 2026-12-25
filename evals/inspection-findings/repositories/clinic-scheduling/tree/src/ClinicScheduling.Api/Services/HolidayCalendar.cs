namespace ClinicScheduling.Api.Services;

public class HolidayCalendar(IHttpClientFactory httpClientFactory)
{
    private HashSet<DateOnly> _holidays = [];

    public async Task LoadAsync(CancellationToken cancellationToken)
    {
        var httpClient = httpClientFactory.CreateClient("holidays");
        _holidays = await httpClient.GetFromJsonAsync<HashSet<DateOnly>>("days.json", cancellationToken) ?? [];
    }

    public bool IsOpen(DateOnly day) => !_holidays.Contains(day);
}

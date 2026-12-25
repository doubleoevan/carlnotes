namespace ClinicScheduling.Domain.Queries;

/// <summary>Asks the service for what the domain's class of this name reads from the database.</summary>
public class AppointmentQueries(HttpClient httpClient)
{
    /// <summary>Counts the patients who wait for a practitioner.</summary>
    public Task<int> CountWaitingAsync(int practitionerId, CancellationToken cancellationToken)
    {
        return httpClient.GetFromJsonAsync<int>($"practitioners/{practitionerId}/waiting", cancellationToken);
    }
}

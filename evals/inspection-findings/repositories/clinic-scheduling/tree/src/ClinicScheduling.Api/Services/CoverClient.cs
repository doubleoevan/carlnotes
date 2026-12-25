namespace ClinicScheduling.Api.Services;

public record Cover(string InsuranceNumber, bool IsActive, int CopayCents);

/// <summary>Reads the covers of patients from the insurers' service.</summary>
public class CoverClient(HttpClient httpClient)
{
    public Task<Cover?> ReadCoverAsync(string insuranceNumber)
    {
        return httpClient.GetFromJsonAsync<Cover>($"covers/{Uri.EscapeDataString(insuranceNumber)}");
    }
}

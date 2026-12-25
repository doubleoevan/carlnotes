namespace ClinicScheduling.Api.Services;

public record Recipient(string Phone, DateTime StartsAt);

public class ReminderSender(IHttpClientFactory httpClientFactory)
{
    private const int ClosureConcurrency = 5;

    /// <summary>Sends every recipient the time of the appointment.</summary>
    public async Task SendRemindersAsync(IReadOnlyList<Recipient> recipients, CancellationToken cancellationToken)
    {
        await Task.WhenAll(recipients.Select(recipient =>
            SendTextAsync(recipient.Phone, $"Your appointment is on {recipient.StartsAt:f}.", cancellationToken)));
    }

    /// <summary>Tells every recipient that the clinic is closed, a few at a time.</summary>
    public async Task SendClosuresAsync(IReadOnlyList<Recipient> recipients, CancellationToken cancellationToken)
    {
        using var places = new SemaphoreSlim(ClosureConcurrency);
        await Task.WhenAll(recipients.Select(async recipient =>
        {
            await places.WaitAsync(cancellationToken);
            try
            {
                await SendTextAsync(recipient.Phone, $"We are closed on {recipient.StartsAt:D}.", cancellationToken);
            }
            finally
            {
                places.Release();
            }
        }));
    }

    private async Task SendTextAsync(string phone, string text, CancellationToken cancellationToken)
    {
        var httpClient = httpClientFactory.CreateClient("messages");
        using var response = await httpClient.PostAsJsonAsync("texts", new { phone, text }, cancellationToken);
        response.EnsureSuccessStatusCode();
    }
}

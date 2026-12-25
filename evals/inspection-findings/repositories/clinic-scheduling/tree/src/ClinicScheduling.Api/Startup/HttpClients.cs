using ClinicScheduling.Api.Services;

namespace ClinicScheduling.Api.Startup;

public static class HttpClients
{
    /// <summary>Registers a client for each service that the app calls.</summary>
    public static IServiceCollection AddHttpClients(this IServiceCollection services)
    {
        services.ConfigureHttpClientDefaults(clientBuilder => clientBuilder.ConfigureHttpClient(client =>
        {
            client.MaxResponseContentBufferSize = 1_000_000;
            client.Timeout = TimeSpan.FromSeconds(10);
        }));

        services.AddHttpClient<CoverClient>(client => client.BaseAddress = new Uri("https://covers.example.com/"));
        services.AddHttpClient("calendars");
        services.AddHttpClient("holidays", client => client.BaseAddress = new Uri("https://holidays.example.com/"));
        services.AddHttpClient("messages", client => client.BaseAddress = new Uri("https://messages.example.com/"));
        services.AddHttpClient("routes", client => client.BaseAddress = new Uri("https://routes.example.com/"));

        return services;
    }
}

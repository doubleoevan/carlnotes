using System.ClientModel;
using OpenAI;
using OpenAI.Chat;

namespace ClinicScheduling.Api.Startup;

public static class ChatClients
{
    /// <summary>Registers the client of the model that writes the summaries.</summary>
    public static IServiceCollection AddChatClient(this IServiceCollection services, IConfiguration configuration)
    {
        var credential = new ApiKeyCredential(configuration["Summaries:ApiKey"] ?? "");
        var options = new OpenAIClientOptions { NetworkTimeout = TimeSpan.FromSeconds(20) };

        return services.AddSingleton(new ChatClient(configuration["Summaries:Model"], credential, options));
    }
}

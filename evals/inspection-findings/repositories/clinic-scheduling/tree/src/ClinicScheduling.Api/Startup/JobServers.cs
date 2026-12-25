using ClinicScheduling.Api.Jobs;
using Hangfire;

namespace ClinicScheduling.Api.Startup;

public static class JobServers
{
    /// <summary>Starts one job server for each queue and the watch over both queues.</summary>
    public static IServiceCollection AddJobServers(this IServiceCollection services)
    {
        services.AddHangfireServer(options =>
        {
            options.ServerName = JobQueues.Reminders;
            options.Queues = [JobQueues.Reminders];
            options.WorkerCount = 10;
        });
        services.AddHangfireServer(options =>
        {
            options.ServerName = JobQueues.Summaries;
            options.Queues = [JobQueues.Summaries];
            options.WorkerCount = 4;
        });

        return services.AddHostedService<QueueWatch>();
    }
}

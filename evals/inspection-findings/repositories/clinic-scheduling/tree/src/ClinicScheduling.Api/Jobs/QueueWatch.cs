using Hangfire;

namespace ClinicScheduling.Api.Jobs;

/// <summary>Logs an error for each queue whose jobs wait for a free worker.</summary>
public class QueueWatch(JobStorage jobStorage, ILogger<QueueWatch> logger) : BackgroundService
{
    private const int WaitingLimit = 100;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            LogWaitingJobs(JobQueues.Reminders);
            LogWaitingJobs(JobQueues.Summaries);
        }
    }

    private void LogWaitingJobs(string queue)
    {
        var waitingCount = jobStorage.GetMonitoringApi().EnqueuedCount(queue);
        if (waitingCount > WaitingLimit)
        {
            logger.LogError("{WaitingCount} jobs wait in the queue {Queue}", waitingCount, queue);
        }
    }
}

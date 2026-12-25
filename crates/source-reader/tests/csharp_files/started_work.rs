//! Checks the C# candidates for work that starts for each item of a list with no limit on how much is under way.

use crate::marked_checks::assert_marked;

/// Names the file that the tests read.
const SOURCE_PATH: &str = "src/Reminders.cs";

/// Starts a class with a method whose body the tests write.
const CLASS_START: &str = r"namespace Acme.Clinic;

public interface IReminder { Task SendAsync(); }

public class Reminder(IEnumerable<IReminder> services, IEnumerable<int> rows, List<IReminder> listed)
{
    private const int MaximumCount = 5;
    private readonly SemaphoreSlim _places = new(5);
    private readonly int _workerCount = Environment.ProcessorCount;

    private Task SendAsync(int id) => Task.CompletedTask;

    private async Task SendLimitedAsync(int id)
    {
        await _places.WaitAsync();
        await SendAsync(id);
    }

    public async Task Run(List<int> ids, List<Task> running, List<Order> orders, IEnumerable<IReminder> passed)
    {
";

/// Checks the marks of a method's body.
fn assert_body(body_text: &str) {
    let source_text = format!("{CLASS_START}{body_text}\n    }}\n}}\n");
    assert_marked("performance", SOURCE_PATH, &[(SOURCE_PATH, &source_text)]);
}

#[test]
fn finds_a_task_for_each_item() {
    assert_body(
        r"        await Task.WhenAll(ids.Select(id => SendAsync(id))); // unboundedRead
        await Task.WhenAll(ids.Select(SendAsync)); // unboundedRead
        await Task.WhenAll(ids.Where(id => id > 3).Select(async id => await SendAsync(id)).ToArray()); // unboundedRead
        await Task.WhenAll(rows.Select(id => SendAsync(id))); // unboundedRead
        await Task.WhenAll(listed.Select(reminder => reminder.SendAsync())); // unboundedRead
        await Task.WhenAll(passed.Select(reminder => reminder.SendAsync())); // unboundedRead
        var tasks = ids.Select(id => SendAsync(id)).ToList();
        await Task.WhenAll(tasks); // unboundedRead
        var others = ids.Select(id => SendAsync(id)).ToList();
        await Task.WhenAll(others.Append(SendAsync(3))); // unboundedRead
        await Task.WhenAll((from id in ids select SendAsync(id))); // unboundedRead
        Func<int, Task> send = SendAsync;
        await Task.WhenAll(ids.Select(id => send(id))); // unboundedRead
        Parallel.ForEach(ids, id => SendAsync(id)); // unboundedRead",
    );

    // a list that a loop fills with tasks
    assert_body(
        r"        var tasks = new List<Task>();
        foreach (var id in ids)
            tasks.Add(SendAsync(id));
        await Task.WhenAll(tasks); // unboundedRead
        foreach (var id in ids)
            _ = Task.Run(() => SendAsync(id)); // unboundedRead
        ids.ForEach(id => Task.Factory.StartNew(() => SendAsync(id))); // unboundedRead",
    );
}

#[test]
fn clears_work_with_a_limit() {
    assert_body(
        r"        await Task.WhenAll(ids.Select(async id => { await _places.WaitAsync(); await SendAsync(id); }));
        await Task.WhenAll(ids.Select(id => SendLimitedAsync(id)));
        foreach (var some in ids.Chunk(20))
            await Task.WhenAll(some.Select(id => SendAsync(id)));
        await Task.WhenAll(ids.Take(20).Select(id => SendAsync(id)));
        await Parallel.ForEachAsync(ids, async (id, token) => await SendAsync(id));
        var options = new ParallelOptions { MaxDegreeOfParallelism = 4 };
        Parallel.ForEach(ids, options, id => SendAsync(id));
        Parallel.ForEach(ids, new ParallelOptions { MaxDegreeOfParallelism = 4 }, id => SendAsync(id));
        foreach (var id in ids)
            await Task.Run(() => SendAsync(id));
        foreach (var id in ids)
        {
            await _places.WaitAsync();
            _ = Task.Run(() => SendAsync(id));
        }",
    );
}

#[test]
fn clears_work_for_a_list_that_stays_short() {
    assert_body(
        r"        await Task.WhenAll(SendAsync(1), SendAsync(2));
        await Task.WhenAll(new[] { 1, 2 }.Select(id => SendAsync(id)));
        await Task.WhenAll(new List<Task> { SendAsync(1), SendAsync(2) });
        await Task.WhenAll([SendAsync(1), SendAsync(2)]);
        await Task.WhenAll(Enum.GetValues<DayOfWeek>().Select(day => SendAsync((int)day)));
        await Task.WhenAll(Enumerable.Range(0, 5).Select(id => SendAsync(id)));
        await Task.WhenAll(Enumerable.Range(0, MaximumCount).Select(id => SendAsync(id)));

        // as many workers as the code or its settings choose
        await Task.WhenAll(Enumerable.Range(0, Environment.ProcessorCount).Select(id => SendAsync(id)));
        await Task.WhenAll(Enumerable.Range(0, ids.Count).Select(id => SendAsync(id))); // unboundedRead
        var workers = new List<Task>();
        for (var place = 0; place < _workerCount; place++)
            workers.Add(SendAsync(place));
        await Task.WhenAll(workers);

        // as many services as the program registers
        await Task.WhenAll(services.Select(service => service.SendAsync()));
        foreach (var service in services)
            _ = Task.Run(() => service.SendAsync());",
    );
}

#[test]
fn clears_tasks_that_run_already() {
    assert_body(
        r"        await Task.WhenAll(running);
        await Task.WhenAll(running.Where(task => !task.IsCompleted));
        await Task.WhenAll(orders.Select(order => order.Sending));
        await Task.WhenAll(orders.Select(order => order.Sending.Task).ToArray());
        await Task.WhenAll(orders.Select(order => order.SendAsync())); // unboundedRead",
    );
}

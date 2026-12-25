namespace ClinicScheduling.Domain.Scheduling;

public class Practitioner
{
    public int Id { get; set; }

    public int ClinicId { get; set; }

    public string FullName { get; set; } = "";

    public string? CalendarUrl { get; set; }
}

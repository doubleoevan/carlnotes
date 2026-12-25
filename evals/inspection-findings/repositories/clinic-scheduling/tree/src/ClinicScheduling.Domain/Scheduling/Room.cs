namespace ClinicScheduling.Domain.Scheduling;

public class Room
{
    public int Id { get; set; }

    public int ClinicId { get; set; }

    public string Name { get; set; } = "";
}

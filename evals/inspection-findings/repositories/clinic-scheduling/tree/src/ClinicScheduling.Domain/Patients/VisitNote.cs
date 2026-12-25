using ClinicScheduling.Domain.Scheduling;

namespace ClinicScheduling.Domain.Patients;

public class VisitNote
{
    public int Id { get; set; }

    public int AppointmentId { get; set; }

    public virtual Appointment Appointment { get; set; } = null!;

    public string Text { get; set; } = "";

    public string? Summary { get; set; }
}

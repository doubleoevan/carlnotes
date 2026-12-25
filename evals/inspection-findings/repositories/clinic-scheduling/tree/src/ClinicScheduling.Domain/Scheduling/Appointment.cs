using ClinicScheduling.Domain.Patients;

namespace ClinicScheduling.Domain.Scheduling;

public class Appointment
{
    public int Id { get; set; }

    public int PatientId { get; set; }

    public virtual Patient Patient { get; set; } = null!;

    public int PractitionerId { get; set; }

    public virtual Practitioner Practitioner { get; set; } = null!;

    public int RoomId { get; set; }

    public DateTime StartsAt { get; set; }

    public int FeeCents { get; set; }

    public AppointmentStatus Status { get; set; }
}

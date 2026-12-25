namespace ClinicScheduling.Domain.Patients;

public class Referral
{
    public int Id { get; set; }

    public int ClinicId { get; set; }

    public int PatientId { get; set; }

    public string Letter { get; set; } = "";

    public string? Summary { get; set; }
}

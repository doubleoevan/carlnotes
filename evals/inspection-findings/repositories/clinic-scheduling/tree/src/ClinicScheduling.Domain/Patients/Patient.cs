namespace ClinicScheduling.Domain.Patients;

public class Patient
{
    public int Id { get; set; }

    public string FullName { get; set; } = "";

    public string Phone { get; set; } = "";

    public string Postcode { get; set; } = "";

    public string InsuranceNumber { get; set; } = "";
}

namespace ClinicScheduling.Domain.Scheduling;

public class Clinic
{
    public int Id { get; set; }

    public string Name { get; set; } = "";

    /// <summary>The model tokens that finance gives the clinic at the start of each month, less what it used.</summary>
    public int ModelTokensLeft { get; set; }
}

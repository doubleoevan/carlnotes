namespace ClinicScheduling.Domain.Billing;

public class Invoice
{
    public int Id { get; set; }

    public int AppointmentId { get; set; }

    public int TotalCents { get; set; }

    public bool IsPaid { get; set; }

    public DateOnly IssuedOn { get; set; }
}

using ClinicScheduling.Domain.Patients;
using ClinicScheduling.Domain.Scheduling;
using Microsoft.EntityFrameworkCore;

namespace ClinicScheduling.Domain;

public partial class ClinicDbContext(DbContextOptions<ClinicDbContext> options) : DbContext(options)
{
    public DbSet<Appointment> Appointments => Set<Appointment>();

    public DbSet<Clinic> Clinics => Set<Clinic>();

    public DbSet<Patient> Patients => Set<Patient>();

    public DbSet<Practitioner> Practitioners => Set<Practitioner>();

    public DbSet<Referral> Referrals => Set<Referral>();

    public DbSet<Room> Rooms => Set<Room>();

    public DbSet<VisitNote> VisitNotes => Set<VisitNote>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Appointment>(appointments =>
        {
            appointments.HasIndex(appointment => new { appointment.PractitionerId, appointment.StartsAt });
            appointments.HasIndex(appointment => new { appointment.RoomId, appointment.StartsAt });
        });
        modelBuilder.Entity<Patient>().HasIndex(patient => patient.FullName);
        modelBuilder.Entity<Patient>().HasIndex(patient => patient.Phone);
        AddBillingIndexes(modelBuilder);
    }
}

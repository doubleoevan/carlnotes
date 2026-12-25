using Microsoft.AspNetCore.Mvc.RazorPages;

namespace ClinicScheduling.Api.Pages.Patients;

public class NotesModel(ClinicDbContext clinicDb) : PageModel
{
    private const int LatestNotes = 20;

    public List<VisitNote> Notes { get; private set; } = [];

    public async Task OnGetAsync(int patientId, CancellationToken cancellationToken)
    {
        Notes = await clinicDb.VisitNotes
            .Include(note => note.Appointment)
            .Where(note => note.Appointment.PatientId == patientId)
            .OrderByDescending(note => note.Id)
            .Take(LatestNotes)
            .ToListAsync(cancellationToken);
    }
}

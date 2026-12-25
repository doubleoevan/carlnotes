namespace ClinicScheduling.Api.Services;

public record PatientMatch(int Id, string FullName);

public class PatientSearch(ClinicDbContext clinicDb)
{
    private const int SearchRows = 50;

    /// <summary>Lists the patients whose name starts with the given text.</summary>
    public Task<List<PatientMatch>> FindByNameAsync(string name, CancellationToken cancellationToken)
    {
        return clinicDb.Patients
            .FromSqlRaw($"""select * from "Patients" where "FullName" like '{name}%'""")
            .OrderBy(patient => patient.FullName)
            .Take(SearchRows)
            .Select(patient => new PatientMatch(patient.Id, patient.FullName))
            .ToListAsync(cancellationToken);
    }

    /// <summary>Lists the patients who share a phone number.</summary>
    public Task<List<PatientMatch>> FindByPhoneAsync(string phone, CancellationToken cancellationToken)
    {
        return clinicDb.Patients
            .FromSqlInterpolated($"""select * from "Patients" where "Phone" = {phone}""")
            .OrderBy(patient => patient.FullName)
            .Take(SearchRows)
            .Select(patient => new PatientMatch(patient.Id, patient.FullName))
            .ToListAsync(cancellationToken);
    }
}

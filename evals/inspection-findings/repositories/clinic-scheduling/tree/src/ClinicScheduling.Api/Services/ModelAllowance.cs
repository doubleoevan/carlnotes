namespace ClinicScheduling.Api.Services;

public class ModelAllowance(ClinicDbContext clinicDb)
{
    /// <summary>Takes tokens from what a clinic has left this month. Throws an exception if too few are left.</summary>
    public async Task ReserveAsync(int clinicId, int tokenCount, CancellationToken cancellationToken)
    {
        var reservedCount = await clinicDb.Clinics
            .Where(clinic => clinic.Id == clinicId && clinic.ModelTokensLeft >= tokenCount)
            .ExecuteUpdateAsync(
                setters => setters.SetProperty(
                    clinic => clinic.ModelTokensLeft,
                    clinic => clinic.ModelTokensLeft - tokenCount),
                cancellationToken);

        if (reservedCount == 0)
        {
            throw new InvalidOperationException($"Clinic {clinicId} has too few model tokens left this month.");
        }
    }
}

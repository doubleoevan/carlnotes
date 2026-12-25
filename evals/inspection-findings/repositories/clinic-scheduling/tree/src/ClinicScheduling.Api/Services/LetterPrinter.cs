using System.Diagnostics;

namespace ClinicScheduling.Api.Services;

public class LetterPrinter
{
    /// <summary>Prints a letter on one of the clinic's printers.</summary>
    public async Task PrintAsync(string printerName, int letterId, CancellationToken cancellationToken)
    {
        using var printing = Process.Start("/bin/sh", $"-c \"lp -d {printerName} /srv/clinic/letters/{letterId}.pdf\"");
        await printing.WaitForExitAsync(cancellationToken);
    }

    /// <summary>Returns whether the print service runs.</summary>
    public async Task<bool> IsRunningAsync(CancellationToken cancellationToken)
    {
        using var status = Process.Start("lpstat", "-r");
        await status.WaitForExitAsync(cancellationToken);

        return status.ExitCode == 0;
    }
}

namespace ClinicScheduling.Domain.Billing;

public static class FeeCalculator
{
    /// <summary>Returns the part of a visit's fee that the patient pays, in cents.</summary>
    public static int ToPatientShare(int feeCents, bool isInsured, bool isChild, bool isFollowUp)
    {
        if (feeCents > 0)
        {
            if (isInsured)
            {
                if (!isChild)
                {
                    if (isFollowUp)
                    {
                        return 0;
                    }

                    return feeCents / 10;
                }

                return 0;
            }

            return feeCents;
        }

        return 0;
    }
}

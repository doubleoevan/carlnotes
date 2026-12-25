using ClinicScheduling.Domain.Billing;
using Xunit;

namespace ClinicScheduling.Tests;

public class FeeCalculatorTests
{
    [Theory]
    [InlineData(8_000, false, false, false, 8_000)]
    [InlineData(8_000, true, false, false, 800)]
    [InlineData(8_000, true, true, false, 0)]
    [InlineData(8_000, true, false, true, 0)]
    public void CalculatesThePatientShare(int feeCents, bool isInsured, bool isChild, bool isFollowUp, int share)
    {
        Assert.Equal(share, FeeCalculator.ToPatientShare(feeCents, isInsured, isChild, isFollowUp));
    }
}

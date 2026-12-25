using OpenAI.Chat;

namespace ClinicScheduling.Api.Services;

public class VisitSummaries(ChatClient chatClient, ModelAllowance modelAllowance)
{
    private const int CallTokens = 5_000;
    private const int LetterCharacters = 12_000;
    private const int SummaryTokens = 400;

    /// <summary>Summarizes a visit note in words that the patient knows.</summary>
    public async Task<string> SummarizeVisitAsync(VisitNote visitNote, CancellationToken cancellationToken)
    {
        ChatCompletion completion = await chatClient.CompleteChatAsync(
            [new SystemChatMessage("Summarize the visit note for the patient."), new UserChatMessage(visitNote.Text)],
            cancellationToken: cancellationToken);

        return completion.Content[0].Text;
    }

    /// <summary>Summarizes a referral letter for the practitioner.</summary>
    public async Task<string> SummarizeReferralAsync(Referral referral, CancellationToken cancellationToken)
    {
        await modelAllowance.ReserveAsync(referral.ClinicId, CallTokens, cancellationToken);
        return await AskWithinAllowanceAsync("Summarize the referral letter.", referral.Letter, cancellationToken);
    }

    private async Task<string> AskWithinAllowanceAsync(string task, string letter, CancellationToken cancellationToken)
    {
        var shortLetter = letter.Length > LetterCharacters ? letter[..LetterCharacters] : letter;
        ChatCompletion completion = await chatClient.CompleteChatAsync(
            [new SystemChatMessage(task), new UserChatMessage(shortLetter)],
            new ChatCompletionOptions { MaxOutputTokenCount = SummaryTokens },
            cancellationToken);

        return completion.Content[0].Text;
    }
}

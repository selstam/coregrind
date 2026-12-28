using CoreGrind.Core.Activities;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Activities;

internal sealed record SavedActivityFit(byte[] Bytes, string Name, DateTimeOffset EndedAtUtc)
{
    public static async Task<SavedActivityFit?> Load(AccountDbContext db, string owner, Guid id, CancellationToken ct)
    {
        var query = db.Activities.AsNoTracking().Where(a => a.Id == id && a.UserId == owner);
        var fit = await query.Select(a => new SavedActivityFit(a.FitFile, a.Name, a.EndedAtUtc)).SingleOrDefaultAsync(ct);
        if (fit is null || !ActivityFit.NeedsDistanceStream(fit.Bytes))
            return fit;

        var legacy = await query.Select(a => new { a.RecordingJson, a.Name, a.EndedAtUtc }).SingleOrDefaultAsync(ct);
        return legacy is null ? null : new(ActivityFit.Generate(ActivityRules.Read(legacy.RecordingJson)), legacy.Name, legacy.EndedAtUtc);
    }
}

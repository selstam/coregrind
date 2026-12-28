using System.Text.Json;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal static class InstanceSettings
{
    public static async Task<IResult> Update(ChangeInstanceName request, AccountDbContext db, CancellationToken cancellation)
    {
        var name = request.Name?.Trim();
        if (name is null || !ValidName(name)) return InvalidName();

        await SaveAsync(name, db, cancellation);
        return Results.Ok(new { name = name.Length == 0 ? null : name });
    }

    internal static bool ValidName(string name) =>
        name.EnumerateRunes().Count() <= SystemSetting.InstanceNameMaxLength && !name.Any(char.IsControl);

    internal static IResult InvalidName() => Results.Problem(statusCode: 400,
        title: $"Enter a single-line name of up to {SystemSetting.InstanceNameMaxLength} characters, or leave it blank.");

    internal static Task SaveAsync(string name, AccountDbContext db, CancellationToken cancellation)
    {
        var json = name.Length == 0 ? null : JsonSerializer.Serialize(name);
        return db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO system_settings (key, value) VALUES ({SystemSetting.InstanceNameKey}, CAST({json} AS jsonb))
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
            """, cancellation);
    }
}

internal sealed record ChangeInstanceName(string? Name);

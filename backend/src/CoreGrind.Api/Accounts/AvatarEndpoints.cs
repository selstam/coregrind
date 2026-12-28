using System.Security.Claims;
using CoreGrind.Infrastructure.Accounts;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;

namespace CoreGrind.Api.Accounts;

internal static class AvatarEndpoints
{
    public static void MapAvatarEndpoints(this RouteGroupBuilder accounts)
    {
        var avatars = accounts.MapGroup("/profile/avatar").RequireAuthorization();
        avatars.MapGet("", GetMetadata);
        avatars.MapGet("/{version:guid}", GetImage);
        avatars.MapPost("", Upload);
        avatars.MapDelete("", Remove);
        avatars.AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            if ((HttpMethods.IsPost(http.Request.Method) || HttpMethods.IsDelete(http.Request.Method))
                && http.Request.Headers.TryGetValue("X-CoreGrind-Owner", out var owner)
                && owner != Owner(http))
                return Results.Problem(statusCode: 409, title: "The account changed. Reopen your profile photo settings.");
            return await next(context);
        });
    }

    private static string Owner(HttpContext context) => context.User.FindFirstValue(ClaimTypes.NameIdentifier)!;

    private static async Task<IResult> GetMetadata(HttpContext context, AccountDbContext db, CancellationToken cancellation)
    {
        var userId = Owner(context);
        var version = await db.ProfileAvatars.Where(avatar => avatar.UserId == userId)
            .Select(avatar => (Guid?)avatar.Version).SingleOrDefaultAsync(cancellation);
        return Metadata(version);
    }

    private static async Task<IResult> GetImage(Guid version, HttpContext context, AccountDbContext db, CancellationToken cancellation)
    {
        var userId = Owner(context);
        var image = await db.ProfileAvatars.Where(avatar => avatar.UserId == userId && avatar.Version == version)
            .Select(avatar => avatar.Image).SingleOrDefaultAsync(cancellation);
        if (image is null) return Results.NotFound();
        context.Response.Headers.XContentTypeOptions = "nosniff";
        return Results.Bytes(image, "image/png");
    }

    private static async Task<IResult> Upload(HttpContext context, AccountDbContext db, CancellationToken cancellation)
    {
        var request = context.Request;
        if (!string.Equals(request.ContentType, "application/octet-stream", StringComparison.OrdinalIgnoreCase))
            return Results.Problem(statusCode: 415, title: "Choose an image and save it from the avatar preview.");
        if (request.ContentLength is long length && length != AvatarPng.PixelBytes)
            return InvalidSize(length);
        var userId = Owner(context);
        if (!await db.RiderProfiles.AnyAsync(profile => profile.UserId == userId && profile.CompletedAtUtc != null, cancellation))
            return Results.Problem(statusCode: 400, title: "Complete setup before saving an avatar.");

        var pixels = new byte[AvatarPng.PixelBytes + 1];
        if (context.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
            limit.MaxRequestBodySize = pixels.Length;
        int count;
        try { count = await request.Body.ReadAtLeastAsync(pixels, pixels.Length, false, cancellation); }
        catch (BadHttpRequestException exception) when (exception.StatusCode == 413)
        {
            return InvalidSize(pixels.Length);
        }
        if (count != AvatarPng.PixelBytes) return InvalidSize(count);
        var image = AvatarPng.Encode(pixels.AsSpan(0, count));
        var version = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO profile_avatars (user_id, version, image) VALUES ({userId}, {version}, {image})
            ON CONFLICT (user_id) DO UPDATE SET version = EXCLUDED.version, image = EXCLUDED.image
            """, cancellation);
        return Metadata(version);
    }

    private static async Task<IResult> Remove(HttpContext context, AccountDbContext db, CancellationToken cancellation)
    {
        var userId = Owner(context);
        await db.ProfileAvatars.Where(avatar => avatar.UserId == userId).ExecuteDeleteAsync(cancellation);
        return Metadata(null);
    }

    private static IResult Metadata(Guid? version) => Results.Ok(new
    {
        AvatarUrl = version is Guid id ? $"/api/v1/account/profile/avatar/{id:D}" : null
    });

    private static IResult InvalidSize(long size) => Results.Problem(
        statusCode: size > AvatarPng.PixelBytes ? 413 : 400,
        title: "The avatar must be a 256 × 256 RGBA crop.");
}

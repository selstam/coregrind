using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace CoreGrind.Api.Tests;

public sealed class ApplicationEndpointsTests : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly HttpClient _client;

    public ApplicationEndpointsTests(WebApplicationFactory<Program> factory)
    {
        _client = factory.WithWebHostBuilder(builder => builder.UseEnvironment("Testing")).CreateClient();
    }

    [Fact]
    public async Task Health_endpoint_reports_healthy()
    {
        using var response = await _client.GetAsync("/health");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("Healthy", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Info_endpoint_returns_app_version_and_environment()
    {
        var info = await _client.GetFromJsonAsync<ApplicationInfo>("/api/v1/info");

        Assert.NotNull(info);
        Assert.Equal("CoreGrind", info.Name);
        Assert.False(string.IsNullOrWhiteSpace(info.Version));
        Assert.Equal($"{info.Version}-{info.CommitSha ?? "dev"}", info.BuildId);
        if (info.CommitSha is not null)
            Assert.Matches("^(?:[0-9a-f]{40}|[0-9a-f]{64})$", info.CommitSha);
        Assert.Equal("Testing", info.Environment);
    }

    [Theory]
    [InlineData("192.0.2.10", "https", HttpStatusCode.ServiceUnavailable)]
    [InlineData("192.0.2.11", "https", HttpStatusCode.BadRequest)]
    [InlineData("192.0.2.10", "http", HttpStatusCode.BadRequest)]
    public async Task Production_accepts_https_forwarding_only_from_the_configured_frontend(
        string peerAddress, string forwardedProto, HttpStatusCode expectedStatus)
    {
        using var root = new WebApplicationFactory<Program>();
        using var production = root.WithWebHostBuilder(builder => builder
            .UseEnvironment("Production")
            .UseSetting("ConnectionStrings:Postgres", "")
            .UseSetting("ReverseProxy:TrustedFrontend", "192.0.2.10"));

        var response = await production.Server.SendAsync(context =>
        {
            context.Connection.RemoteIpAddress = IPAddress.Parse(peerAddress);
            context.Request.Scheme = "http";
            context.Request.Method = "GET";
            context.Request.Path = "/api/v1/account/options";
            context.Request.Headers["X-Forwarded-Proto"] = forwardedProto;
        });

        Assert.Equal((int)expectedStatus, response.Response.StatusCode);
    }

    [Theory]
    [InlineData("/api/v1/fitness/load")]
    [InlineData("/api/v1/fitness/power-curve")]
    public async Task Fitness_endpoints_use_the_account_middleware(string path)
    {
        using var root = new WebApplicationFactory<Program>();
        using var unconfigured = root.WithWebHostBuilder(builder => builder
            .UseEnvironment("Testing")
            .UseSetting("ConnectionStrings:Postgres", ""));
        using var client = unconfigured.CreateClient();

        using var response = await client.GetAsync(path);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl?.ToString());
    }

    [Fact]
    public void Database_commands_are_not_logged_at_information()
    {
        using var root = new WebApplicationFactory<Program>();
        using var factory = root.WithWebHostBuilder(builder => builder
            .UseEnvironment("Production")
            .UseSetting("ConnectionStrings:Postgres", ""));
        var logger = factory.Services.GetRequiredService<ILoggerFactory>()
            .CreateLogger("Microsoft.EntityFrameworkCore.Database.Command");

        Assert.False(logger.IsEnabled(LogLevel.Information));
        Assert.True(logger.IsEnabled(LogLevel.Warning));
    }

    private sealed record ApplicationInfo(string Name, string Version, string Environment, string BuildId, string? CommitSha);
}

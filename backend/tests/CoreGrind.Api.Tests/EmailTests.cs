using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using CoreGrind.Infrastructure.Accounts;
using CoreGrind.Infrastructure.Email;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using MimeKit;

namespace CoreGrind.Api.Tests;

public sealed class EmailTests(AccountDatabase database) : IClassFixture<AccountDatabase>
{
    private const string AccountPath = "/api/v1/account/";

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Admin_test_sends_to_the_signed_in_account_and_requires_csrf()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        using var root = database.CreateFactory();
        using var factory = root.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration(
            (_, config) => config.AddInMemoryCollection(Settings(listener))));
        using var admin = factory.CreateClient();
        using var member = factory.CreateClient();
        const string address = "admin@example.invalid";

        using var anonymous = await member.GetAsync(AccountPath + "email");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        await Register(admin, address);
        await Register(member, "member@example.invalid");
        using var memberStatus = await member.GetAsync(AccountPath + "email");
        Assert.Equal(HttpStatusCode.Forbidden, memberStatus.StatusCode);
        using var memberSend = await Post(member, "email/test", new { });
        Assert.Equal(HttpStatusCode.Forbidden, memberSend.StatusCode);
        using var noCsrf = await admin.PostAsJsonAsync(AccountPath + "email/test", new { });
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);

        var status = await admin.GetFromJsonAsync<JsonElement>(AccountPath + "email");
        Assert.True(status.GetProperty("configured").GetBoolean());
        Assert.True(status.GetProperty("environmentManaged").GetBoolean());
        Assert.Equal(JsonValueKind.Null, status.GetProperty("settings").ValueKind);
        Assert.False(status.GetProperty("passwordStored").GetBoolean());
        var receipt = Receive(listener, address, timeout.Token);
        using var sent = await Post(admin, "email/test", new { recipient = "other@example.invalid" });
        Assert.Equal(HttpStatusCode.NoContent, sent.StatusCode);
        var message = await receipt;
        Assert.Contains("Subject: CoreGrind test email", message);
        Assert.Contains("This is a test email from your CoreGrind server.", message);
        Assert.DoesNotContain("other@example.invalid", message);
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Migration_seeds_branded_subjects_and_multipart_messages()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var sender = new TemplatedEmailSender(db, CreateSender(listener),
            PublicSiteOrigin.Parse("https://coregrind.example.invalid", false));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        const string url = "https://coregrind.example.invalid/start?code=fake&lang=sv";
        var values = new Dictionary<string, string> { ["actionUrl"] = url, ["senderName"] = "Example Rider" };
        values["coreGrindUrl"] = url;
        values["firstName"] = "Example Rider";
        var subjects = new Dictionary<string, string>
        {
            [EmailTemplateKeys.PasswordReset] = "Reset your CoreGrind password",
            [EmailTemplateKeys.EmailVerification] = "Verify your email for CoreGrind",
            [EmailTemplateKeys.AccountInvitation] = "You’re invited to CoreGrind",
            [EmailTemplateKeys.FriendRequest] = "You have a friend request on CoreGrind",
            [EmailTemplateKeys.Welcome] = "Welcome to CoreGrind – Let's get riding! 🚴",
        };

        foreach (var (key, subject) in subjects)
        {
            using var message = await SendAndRead(sender, listener, key, "sv-SE", values, timeout.Token);
            Assert.Equal(subject, message.Subject);
            Assert.IsType<MultipartAlternative>(message.Body);
            Assert.Contains(url, message.TextBody);
            Assert.Contains("<html lang=\"en\">", message.HtmlBody);
            Assert.Contains("Earn every watt.", message.HtmlBody);
            Assert.Contains("#d5fa39", message.HtmlBody);
            Assert.Contains("code=fake&amp;lang=sv", message.HtmlBody);
            Assert.DoesNotContain("{{", message.HtmlBody);
            Assert.DoesNotContain("{{", message.TextBody);
            Assert.Contains("src=\"https://coregrind.example.invalid/coregrind-app-icon-dark.png\"", message.HtmlBody);
            if (key == EmailTemplateKeys.FriendRequest)
            {
                Assert.Contains("Example Rider wants to connect", message.HtmlBody);
                Assert.Contains("Example Rider wants to connect", message.TextBody);
            }
            if (key == EmailTemplateKeys.Welcome)
            {
                Assert.Contains("Example Rider", message.HtmlBody);
                Assert.Contains("Let’s get riding", message.TextBody);
                Assert.Contains("Let's get riding", message.HtmlBody);
                Assert.DoesNotContain("''", message.HtmlBody);
                Assert.Contains("coregrind.example.invalid/start?code=fake&amp;lang=sv", message.HtmlBody);
                Assert.Contains("coregrind.example.invalid/start?code=fake&lang=sv", message.TextBody);
            }
        }
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Welcome_first_name_is_escaped_and_not_treated_as_template_syntax()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var sender = new TemplatedEmailSender(db, CreateSender(listener),
            PublicSiteOrigin.Parse("https://coregrind.example.invalid", false));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var values = new Dictionary<string, string>
        {
            ["firstName"] = "<Rider> {{appName}}",
            ["coreGrindUrl"] = "https://coregrind.example.invalid/",
        };
        using var message = await SendAndRead(sender, listener, EmailTemplateKeys.Welcome, "en", values, timeout.Token);
        Assert.Contains("&lt;Rider&gt; {{appName}}", message.HtmlBody);
        Assert.Contains("<Rider> {{appName}}", message.TextBody);
        Assert.DoesNotContain("<Rider> CoreGrind", message.HtmlBody);
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Friend_request_sender_name_is_escaped_and_not_treated_as_template_syntax()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var sender = new TemplatedEmailSender(db, CreateSender(listener),
            PublicSiteOrigin.Parse("https://coregrind.example.invalid", false));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var values = new Dictionary<string, string>
        {
            ["actionUrl"] = "https://coregrind.example.invalid/social/requests/123e4567-e89b-42d3-a456-426614174000",
            ["senderName"] = "<Rider> {{appName}}",
        };
        using var message = await SendAndRead(sender, listener, EmailTemplateKeys.FriendRequest, "en", values, timeout.Token);
        Assert.Contains("&lt;Rider&gt; {{appName}} wants to connect", message.HtmlBody);
        Assert.Contains("<Rider> {{appName}} wants to connect", message.TextBody);
        Assert.DoesNotContain("CoreGrind wants to connect", message.HtmlBody);
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task First_workout_template_renders_all_values_and_escapes_rider_and_workout_names()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var sender = new TemplatedEmailSender(db, CreateSender(listener),
            PublicSiteOrigin.Parse("https://coregrind.example.invalid", false));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var values = new Dictionary<string, string>
        {
            ["firstName"] = "<Rider>",
            ["workoutName"] = "<Tempo & Co>",
            ["duration"] = "42:30",
            ["averagePower"] = "Not available",
            ["normalizedPower"] = "Not available",
            ["intensityFactor"] = "Not available",
            ["tss"] = "Not available",
            ["activityUrl"] = "https://coregrind.example.invalid/rides/123e4567-e89b-42d3-a456-426614174000",
            ["performanceUrl"] = "https://coregrind.example.invalid/performance",
        };
        using var message = await SendAndRead(sender, listener, EmailTemplateKeys.FirstWorkout, "en", values, timeout.Token);

        Assert.Equal("First ride in the books! 🎉", message.Subject);
        Assert.Contains("&lt;Rider&gt;", message.HtmlBody);
        Assert.Contains("&lt;Tempo &amp; Co&gt;", message.HtmlBody);
        Assert.Contains("View your activity", message.HtmlBody);
        Assert.Contains("Explore your performance", message.HtmlBody);
        Assert.Contains("Not available", message.TextBody);
        Assert.Contains(values["activityUrl"], message.TextBody);
        Assert.Contains(values["performanceUrl"], message.TextBody);
        Assert.DoesNotContain("{{", message.HtmlBody);
        Assert.DoesNotContain("{{", message.TextBody);
        Assert.Contains("coregrind-app-icon-dark.png", message.HtmlBody);
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task First_workout_reminder_template_renders_all_links_and_escapes_the_name()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var sender = new TemplatedEmailSender(db, CreateSender(listener),
            PublicSiteOrigin.Parse("https://coregrind.example.invalid", false));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var values = new Dictionary<string, string>
        {
            ["firstName"] = "<Rider>",
            ["libraryUrl"] = "https://coregrind.example.invalid/library",
            ["plansUrl"] = "https://coregrind.example.invalid/plans",
            ["emailSettingsUrl"] = "https://coregrind.example.invalid/settings/email",
        };
        using var message = await SendAndRead(sender, listener, EmailTemplateKeys.FirstWorkoutReminder, "sv-SE",
            values, timeout.Token);

        Assert.Equal("Ready for your first ride? 🚴", message.Subject);
        Assert.Contains("&lt;Rider&gt;", message.HtmlBody);
        foreach (var url in values.Values.Skip(1))
        {
            Assert.Contains($"href=\"{url}\"", message.HtmlBody);
            Assert.Contains(url, message.TextBody);
        }
        Assert.DoesNotContain("{{", message.HtmlBody);
        Assert.DoesNotContain("{{", message.TextBody);
        Assert.Contains("coregrind-app-icon-dark.png", message.HtmlBody);
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Inactivity_reminder_template_renders_all_links_and_escapes_rider_and_ride_names()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var sender = new TemplatedEmailSender(db, CreateSender(listener),
            PublicSiteOrigin.Parse("https://coregrind.example.invalid", false));
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var values = new Dictionary<string, string>
        {
            ["firstName"] = "<Rider>",
            ["lastRideLine"] = "Your last ride was <Tempo & Co> on 14 November 2026.",
            ["libraryUrl"] = "https://coregrind.example.invalid/library",
            ["calendarUrl"] = "https://coregrind.example.invalid/calendar",
            ["emailSettingsUrl"] = "https://coregrind.example.invalid/settings/email",
        };
        using var message = await SendAndRead(sender, listener, EmailTemplateKeys.InactivityReminder, "sv-SE",
            values, timeout.Token);

        Assert.Equal("Ready for your next ride? 🚴", message.Subject);
        Assert.Contains("&lt;Rider&gt;", message.HtmlBody);
        Assert.Contains("&lt;Tempo &amp; Co&gt; on 14 November 2026.", message.HtmlBody);
        Assert.Contains(values["lastRideLine"], message.TextBody);
        foreach (var url in values.Values.Skip(2))
        {
            Assert.Contains($"href=\"{url}\"", message.HtmlBody);
            Assert.Contains(url, message.TextBody);
        }
        Assert.DoesNotContain("{{", message.HtmlBody);
        Assert.DoesNotContain("{{", message.TextBody);
        Assert.Contains("coregrind-app-icon-dark.png", message.HtmlBody);
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Locale_resolution_and_operator_edits_are_applied_to_the_next_email()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        const string key = "locale-fixture";
        foreach (var language in new[] { "en", "sv", "sv-se" })
        {
            db.EmailTemplates.Add(new EmailTemplate
            {
                Key = key, Locale = language, Subject = language + " {{ riderName }}",
                HtmlBody = "<p>{{riderName}}</p>", TextBody = "{{riderName}}",
            });
        }
        await db.SaveChangesAsync();

        var sender = new TemplatedEmailSender(db, CreateSender(listener), PublicSiteOrigin.Parse(null, false));
        var values = new Dictionary<string, string> { ["riderName"] = "A & B <Rider>" };
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        foreach (var (requested, selected) in new[] { ("sv-SE", "sv-se"), ("sv-FI", "sv"), ("fr-FR", "en") })
        {
            using var message = await SendAndRead(sender, listener, key, requested, values, timeout.Token);
            Assert.Equal(selected + " A & B <Rider>", message.Subject);
            Assert.Equal("A & B <Rider>", message.TextBody?.TrimEnd());
            Assert.Equal("<p>A &amp; B &lt;Rider&gt;</p>", message.HtmlBody?.TrimEnd());
        }

        await db.EmailTemplates.Where(t => t.Key == key && t.Locale == "sv-se")
            .ExecuteUpdateAsync(setters => setters.SetProperty(t => t.Subject, "Edited {{appName}} subject"));
        using var edited = await SendAndRead(sender, listener, key, "sv-SE", values, timeout.Token);
        Assert.Equal("Edited CoreGrind subject", edited.Subject);
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Missing_templates_bad_urls_and_bad_substitutions_do_not_reach_smtp()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var sender = new TemplatedEmailSender(db, CreateSender(listener),
            PublicSiteOrigin.Parse("https://coregrind.example.invalid", false));
        const string recipient = "admin@example.invalid";
        var values = new Dictionary<string, string>();
        Assert.Equal(EmailSendResult.TemplateNotFound,
            await sender.SendAsync("unknown", "en", recipient, values, CancellationToken.None));
        Assert.Equal(EmailSendResult.InvalidTemplate,
            await sender.SendAsync(EmailTemplateKeys.PasswordReset, "en", recipient, values, CancellationToken.None));
        values["actionUrl"] = "javascript:void(0)";
        Assert.Equal(EmailSendResult.InvalidTemplate,
            await sender.SendAsync(EmailTemplateKeys.PasswordReset, "en", recipient, values, CancellationToken.None));

        const string key = "invalid-fixture";
        db.EmailTemplates.Add(new EmailTemplate
        {
            Key = key, Locale = "en", Subject = "{{riderName}}",
            HtmlBody = "<p>{{{riderName}}}</p>", TextBody = "{{riderName}}",
        });
        await db.SaveChangesAsync();
        values["riderName"] = "Someone";
        Assert.Equal(EmailSendResult.InvalidTemplate,
            await sender.SendAsync(key, "en", recipient, values, CancellationToken.None));
        await db.EmailTemplates.Where(t => t.Key == key)
            .ExecuteUpdateAsync(setters => setters.SetProperty(t => t.HtmlBody, "<p>{{riderName}}</p>"));
        values["riderName"] = "Someone\r\nInjected: header";
        Assert.Equal(EmailSendResult.InvalidTemplate,
            await sender.SendAsync(key, "en", recipient, values, CancellationToken.None));
        Assert.False(listener.Pending());
    }

    [Fact]
    [Trait("Category", "Postgres")]
    public async Task Template_images_use_the_configured_site_and_reject_unsafe_paths()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var factory = database.CreateFactory();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountDbContext>();
        var site = PublicSiteOrigin.Parse("https://coregrind.example.invalid:8443", false);
        var smtp = CreateSender(listener);
        var sender = new TemplatedEmailSender(db, smtp, site);
        const string key = "image-fixture";
        const string recipient = "admin@example.invalid";
        db.EmailTemplates.Add(new EmailTemplate
        {
            Key = key, Locale = "en", Subject = "{{appName}} image test", TextBody = "Text alternative",
            HtmlBody = """<img src="{{image:logo.png}}" alt="CoreGrind"><img src="{{image:</images/roll å.png>}}" alt="">""",
        });
        await db.SaveChangesAsync();

        var values = new Dictionary<string, string>();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        using var message = await SendAndRead(sender, listener, key, "en", values, timeout.Token);
        Assert.Contains("src=\"https://coregrind.example.invalid:8443/logo.png\"", message.HtmlBody);
        Assert.Contains("src=\"https://coregrind.example.invalid:8443/images/roll%20%C3%A5.png\"", message.HtmlBody);
        Assert.Equal("Text alternative", message.TextBody?.TrimEnd());

        var withoutOrigin = new TemplatedEmailSender(db, smtp, PublicSiteOrigin.Parse(null, false));
        Assert.Equal(EmailSendResult.InvalidTemplate,
            await withoutOrigin.SendAsync(key, "en", recipient, values, timeout.Token));

        var row = db.EmailTemplates.Where(template => template.Key == key);
        foreach (var path in new[] { "https://other.invalid/logo.png", "//other.invalid/logo.png",
                                     "../logo.png", "images/.. /logo.png", "images/%2e%2e/logo.png", "logo.png?tracking=1",
                                     @"images\logo.png", "logo.png\" onerror=\"bad", "logo.png#x" })
        {
            var html = "<img src=\"{{image:" + path + "}}\">";
            await row.ExecuteUpdateAsync(setters => setters.SetProperty(template => template.HtmlBody, html),
                timeout.Token);
            Assert.Equal(EmailSendResult.InvalidTemplate,
                await sender.SendAsync(key, "en", recipient, values, timeout.Token));
        }

        await row.ExecuteUpdateAsync(setters => setters
            .SetProperty(template => template.HtmlBody, "<p>Body</p>")
            .SetProperty(template => template.Subject, "{{image:logo.png}}"), timeout.Token);
        Assert.Equal(EmailSendResult.InvalidTemplate,
            await sender.SendAsync(key, "en", recipient, values, timeout.Token));
        Assert.False(listener.Pending());
    }

    [Theory]
    [InlineData("SECURESOCKETOPTIONS", "StartTlsWhenAvailable")]
    [InlineData("AUTHENTICATE", "true")]
    [InlineData("TIMEOUTMILLISECONDS", "0")]
    [InlineData("MAILFROM", "invalid sender")]
    public async Task Invalid_settings_do_not_attempt_delivery(string setting, string value)
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var values = Settings(listener);
        values[$"COREGRIND_SMTP_{setting}"] = value;
        var sender = new SmtpEmailSender(new ConfigurationBuilder().AddInMemoryCollection(values).Build());
        Assert.False(sender.IsConfigured);
        Assert.Equal(EmailSendResult.NotConfigured,
            await sender.SendTestAsync("admin@example.invalid", CancellationToken.None));
        Assert.False(listener.Pending());
    }

    [Fact]
    public async Task Required_starttls_rejects_a_plain_smtp_server()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var values = Settings(listener);
        values["COREGRIND_SMTP_SECURESOCKETOPTIONS"] = "StartTls";
        var sender = new SmtpEmailSender(new ConfigurationBuilder().AddInMemoryCollection(values).Build());
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var send = sender.SendTestAsync("admin@example.invalid", timeout.Token);
        using var peer = await listener.AcceptTcpClientAsync(timeout.Token);
        using var stream = peer.GetStream();
        using var reader = new StreamReader(stream);
        using var writer = new StreamWriter(stream) { NewLine = "\r\n", AutoFlush = true };
        await writer.WriteLineAsync("220 localhost SMTP");
        Assert.StartsWith("EHLO ", await reader.ReadLineAsync(timeout.Token));
        await writer.WriteLineAsync("250 localhost");
        Assert.Equal(EmailSendResult.Failed, await send);
        Assert.Null(await reader.ReadLineAsync(timeout.Token));
    }

    [Fact]
    public async Task A_relay_that_never_sends_a_greeting_times_out()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var values = Settings(listener);
        values["COREGRIND_SMTP_TIMEOUTMILLISECONDS"] = "500";
        var sender = new SmtpEmailSender(new ConfigurationBuilder().AddInMemoryCollection(values).Build());
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(5));

        Assert.Equal(EmailSendResult.TimedOut,
            await sender.SendTestAsync("admin@example.invalid", deadline.Token));
    }

    internal static Dictionary<string, string?> Settings(TcpListener listener) => new()
    {
        ["COREGRIND_SMTP_HOST"] = "127.0.0.1",
        ["COREGRIND_SMTP_PORT"] = ((IPEndPoint)listener.LocalEndpoint).Port.ToString(),
        ["COREGRIND_SMTP_SECURESOCKETOPTIONS"] = "None",
        ["COREGRIND_SMTP_AUTHENTICATE"] = "false",
        ["COREGRIND_SMTP_MAILFROM"] = "sender@example.invalid",
        ["COREGRIND_SMTP_TIMEOUTMILLISECONDS"] = "5000",
    };

    private static SmtpEmailSender CreateSender(TcpListener listener) =>
        new(new ConfigurationBuilder().AddInMemoryCollection(Settings(listener)).Build());

    private static async Task<MimeMessage> SendAndRead(TemplatedEmailSender sender, TcpListener listener,
        string key, string locale, IReadOnlyDictionary<string, string> values, CancellationToken cancellation)
    {
        const string recipient = "admin@example.invalid";
        var receipt = Receive(listener, recipient, cancellation);
        Assert.Equal(EmailSendResult.Accepted, await sender.SendAsync(key, locale, recipient, values, cancellation));
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(await receipt));
        return await MimeMessage.LoadAsync(stream, cancellation);
    }

    internal static async Task<string> Receive(TcpListener listener, string recipient, CancellationToken cancellation)
    {
        using var peer = await listener.AcceptTcpClientAsync(cancellation);
        using var stream = peer.GetStream();
        using var reader = new StreamReader(stream);
        using var writer = new StreamWriter(stream) { NewLine = "\r\n", AutoFlush = true };
        await writer.WriteLineAsync("220 localhost SMTP");
        Assert.StartsWith("EHLO ", await reader.ReadLineAsync(cancellation));
        await writer.WriteLineAsync("250 localhost");
        Assert.StartsWith("MAIL FROM:<sender@example.invalid>", await reader.ReadLineAsync(cancellation));
        await writer.WriteLineAsync("250 OK");
        Assert.StartsWith($"RCPT TO:<{recipient}>", await reader.ReadLineAsync(cancellation));
        await writer.WriteLineAsync("250 OK");
        Assert.Equal("DATA", await reader.ReadLineAsync(cancellation));
        await writer.WriteLineAsync("354 End with a dot");
        var message = new StringBuilder();
        while (await reader.ReadLineAsync(cancellation) is { } line)
        {
            if (line == ".")
            {
                await writer.WriteLineAsync("250 Message accepted");
                return message.ToString();
            }
            message.AppendLine(line);
        }
        throw new EndOfStreamException("SMTP client disconnected before ending the message.");
    }

    private static async Task Register(HttpClient client, string email)
    {
        const string password = "Synthetic email fixture password 38";
        using var created = await Post(client, "register", new { email, password, confirmPassword = password });
        created.EnsureSuccessStatusCode();
    }

    internal static async Task<HttpResponseMessage> Post(HttpClient client, string path, object body,
        bool confirmRegistration = true)
    {
        var csrf = await client.GetFromJsonAsync<JsonElement>(AccountPath + "csrf");
        using var request = new HttpRequestMessage(HttpMethod.Post, AccountPath + path)
        {
            Content = JsonContent.Create(body),
        };
        request.Headers.Add("X-CSRF-TOKEN", csrf.GetProperty("token").GetString());
        if (path == "profile" && !client.DefaultRequestHeaders.Contains("X-CoreGrind-Owner"))
        {
            var session = await client.GetFromJsonAsync<JsonElement>(AccountPath + "session");
            request.Headers.Add("X-CoreGrind-Owner", session.GetProperty("id").GetString());
        }
        var response = await client.SendAsync(request);
        return confirmRegistration
            ? await TestConfirmationMail.CompleteRegistrationAsync(client, path, body, response)
            : response;
    }
}

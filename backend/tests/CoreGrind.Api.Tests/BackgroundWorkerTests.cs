using CoreGrind.Api.Accounts;
using CoreGrind.Api.InstanceReporting;
using CoreGrind.Api.Plans;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;

namespace CoreGrind.Api.Tests;

public sealed class BackgroundWorkerTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);

    public static IEnumerable<object[]> WorkerCases()
    {
        foreach (var worker in Enum.GetValues<WorkerKind>())
        {
            yield return [worker, FailureKind.WrappedDatabase, LogLevel.Warning];
            yield return [worker, FailureKind.Unexpected, LogLevel.Error];
            yield return [worker, FailureKind.Cancellation,
                worker == WorkerKind.PlanSync ? LogLevel.Warning : LogLevel.Error];
        }
    }

    [Theory]
    [MemberData(nameof(WorkerCases))]
    public async Task Failure_is_logged_and_the_next_cycle_runs(WorkerKind worker, FailureKind failureKind, LogLevel expectedLevel)
    {
        var clock = new ManualTimeProvider();
        var failure = Failure(failureKind);
        var scopes = new FailingScopeFactory(failure);
        var logs = new CapturingLoggerProvider();
        using var host = CreateHost(worker, scopes, clock, logs);

        await host.StartAsync().WaitAsync(Timeout);
        if (worker == WorkerKind.Retention)
        {
            await scopes.WaitForCallsAsync(1);
            await clock.TimerCreated.WaitAsync(Timeout);
            clock.Tick();
            await scopes.WaitForCallsAsync(2);
        }
        else
        {
            await clock.TimerCreated.WaitAsync(Timeout);
            clock.Tick();
            await scopes.WaitForCallsAsync(1);
            clock.Tick();
            await scopes.WaitForCallsAsync(2);
        }

        await logs.WaitForEntriesAsync(expectedLevel, 2);
        var lifetime = host.Services.GetRequiredService<IHostApplicationLifetime>();
        Assert.False(lifetime.ApplicationStopping.IsCancellationRequested);
        Assert.Equal(2, scopes.Calls);
        Assert.Equal(2, logs.Entries.Count(entry => entry.Level == expectedLevel));
        Assert.All(logs.Entries.Where(entry => entry.Level == expectedLevel),
            log => Assert.Equal(expectedLevel == LogLevel.Error ? failure : null, log.Exception));

        await host.StopAsync().WaitAsync(Timeout);
        Assert.False(host.Services.GetServices<IHostedService>().OfType<BackgroundService>().Single().ExecuteTask!.IsFaulted);
    }

    [Theory]
    [InlineData(WorkerKind.PlanSync)]
    [InlineData(WorkerKind.HubMetrics)]
    [InlineData(WorkerKind.Retention)]
    public async Task Shutdown_cancellation_stops_normally(WorkerKind worker)
    {
        var clock = new ManualTimeProvider();
        var scopes = new FailingScopeFactory(new KeyNotFoundException("should not run"));
        var logs = new CapturingLoggerProvider();
        using var host = CreateHost(worker, scopes, clock, logs);

        await host.StartAsync().WaitAsync(Timeout);
        if (worker == WorkerKind.Retention) await scopes.WaitForCallsAsync(1);
        await clock.TimerCreated.WaitAsync(Timeout);
        var errorsBeforeStop = logs.Entries.Count(entry => entry.Level == LogLevel.Error);
        await host.StopAsync().WaitAsync(Timeout);

        var service = host.Services.GetServices<IHostedService>().OfType<BackgroundService>().Single();
        Assert.NotNull(service.ExecuteTask);
        Assert.False(service.ExecuteTask.IsFaulted);
        Assert.Equal(errorsBeforeStop, logs.Entries.Count(entry => entry.Level == LogLevel.Error));
    }

    private static IHost CreateHost(WorkerKind worker, FailingScopeFactory scopes, ManualTimeProvider clock,
        CapturingLoggerProvider logs) => new HostBuilder()
        .ConfigureLogging(logging =>
        {
            logging.ClearProviders();
            logging.AddProvider(logs);
        })
        .ConfigureServices(services =>
        {
            services.AddSingleton<IServiceScopeFactory>(scopes);
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton(new AccountAvailability(true, true));
            services.AddSingleton<IHostedService>(serviceProvider => worker switch
            {
                WorkerKind.PlanSync => new HubPlanSyncWorker(scopes, new AccountAvailability(true, true), clock,
                    serviceProvider.GetRequiredService<ILogger<HubPlanSyncWorker>>()),
                WorkerKind.Retention => new AccountActivityRetention(scopes,
                    Options.Create(new AccountActivityRetentionOptions()), clock,
                    serviceProvider.GetRequiredService<ILogger<AccountActivityRetention>>()),
                WorkerKind.HubMetrics => new HubMetricsWorker(scopes, new AccountAvailability(true, true), clock,
                    serviceProvider.GetRequiredService<ILogger<HubMetricsWorker>>()),
                _ => throw new ArgumentOutOfRangeException(nameof(worker)),
            });
        }).Build();

    private static Exception Failure(FailureKind kind) => kind switch
    {
        FailureKind.WrappedDatabase => new InvalidOperationException("database unavailable", new NpgsqlException("offline")),
        FailureKind.Unexpected => new KeyNotFoundException("unexpected document shape"),
        FailureKind.Cancellation => new OperationCanceledException("operation canceled"),
        _ => throw new ArgumentOutOfRangeException(nameof(kind)),
    };

    public enum WorkerKind
    {
        PlanSync,
        Retention,
        HubMetrics,
    }

    public enum FailureKind
    {
        WrappedDatabase,
        Unexpected,
        Cancellation,
    }

    private sealed class FailingScopeFactory(Exception failure) : IServiceScopeFactory
    {
        private readonly SemaphoreSlim _callsChanged = new(0);
        private int _calls;

        public int Calls => Volatile.Read(ref _calls);

        public IServiceScope CreateScope()
        {
            Interlocked.Increment(ref _calls);
            _callsChanged.Release();
            throw failure;
        }

        public async Task WaitForCallsAsync(int count)
        {
            while (Calls < count) await _callsChanged.WaitAsync(Timeout);
        }
    }

    private sealed class ManualTimeProvider : TimeProvider
    {
        private readonly TaskCompletionSource _timerCreated = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private ManualTimer? _timer;

        public Task TimerCreated => _timerCreated.Task;

        public override DateTimeOffset GetUtcNow() => DateTimeOffset.UtcNow;

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = new ManualTimer(callback, state);
            _timer = timer;
            _timerCreated.TrySetResult();
            return timer;
        }

        public void Tick() => (Volatile.Read(ref _timer) ?? throw new InvalidOperationException("Timer not created.")).Tick();
    }

    private sealed class ManualTimer(TimerCallback callback, object? state) : ITimer
    {
        public void Tick() => callback(state);
        public bool Change(TimeSpan dueTime, TimeSpan period) => true;
        public void Dispose() { }
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private sealed record LogEntry(LogLevel Level, string Message, Exception? Exception);

    private sealed class CapturingLoggerProvider : ILoggerProvider
    {
        private readonly List<LogEntry> _entries = [];
        private readonly SemaphoreSlim _entryChanged = new(0);
        public IReadOnlyList<LogEntry> Entries
        {
            get { lock (_entries) return _entries.ToArray(); }
        }

        public ILogger CreateLogger(string categoryName) => new CapturingLogger(this);
        public void Dispose() { }

        public async Task WaitForEntriesAsync(LogLevel level, int count)
        {
            while (Entries.Count(entry => entry.Level == level) < count)
                await _entryChanged.WaitAsync(Timeout);
        }

        private void Add(LogEntry entry)
        {
            lock (_entries) _entries.Add(entry);
            _entryChanged.Release();
        }

        private sealed class CapturingLogger(CapturingLoggerProvider owner) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
                Func<TState, Exception?, string> formatter) => owner.Add(new LogEntry(logLevel, formatter(state, exception), exception));
        }
    }
}

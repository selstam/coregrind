namespace CoreGrind.Api.Social;

internal sealed class LiveRideStore(TimeProvider clock)
{
    internal const int MaximumRegistrationBytes = 2 * 1024 * 1024;
    private const int MaximumTraces = 128;
    private const int MaximumSessions = 4096;
    private const int MaximumSamples = 3600;
    private static readonly TimeSpan Liveness = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan CheerLiveness = TimeSpan.FromSeconds(8);
    // A ride accepts updates and cheers only within this time of its start.
    internal static readonly TimeSpan SessionLifetime = TimeSpan.FromDays(8);

    private readonly object gate = new();
    private readonly Dictionary<Guid, Entry> sessions = [];
    private readonly Dictionary<string, string> listSubscribers = [];
    private long revision;
    private long sentRevision = -1;
    // Order privacy changes with registration and SignalR delivery on this API instance.
    internal SemaphoreSlim VisibilityGate { get; } = new(1);

    private sealed class Entry(string owner, DateTimeOffset startedAtUtc)
    {
        public string Owner { get; } = owner;
        public DateTimeOffset StartedAtUtc { get; } = startedAtUtc;
        public string RiderName { get; set; } = "";
        public Guid? AvatarVersion { get; set; }
        public RidePlan? Plan { get; set; }
        public LiveRideFrame? Latest { get; set; }
        public List<LivePowerPoint> Trace { get; } = [];
        public List<LiveRideFrame> Pending { get; } = [];
        public Dictionary<string, string> Watchers { get; } = [];
        // A null set represents a Public ride. A restricted ride can have an empty audience.
        public HashSet<string>? Friends { get; set; }
        public bool Listed { get; set; }
        public bool Ended { get; set; }
        public bool EndPending { get; set; }
        public Guid? WatchChannel { get; set; }
        public bool Withdrawn { get; set; }
        public int CheerCount { get; set; }
        public DateTimeOffset LastSeenUtc { get; set; }
    }

    // Native workout target ratio × maximum profile FTP × maximum intensity.
    private const double MaximumTargetWatts = 10_000 * 3_000 * 1.5;
    internal static bool ValidTargetWatts(double? watts) => watts is null or (>= 0 and <= MaximumTargetWatts);

    internal int Publish(Guid id, string owner, string riderName, RideUpdate update, Guid? avatarVersion = null,
        int cheerCount = 0, HashSet<string>? friends = null)
    {
        var now = clock.GetUtcNow();
        if (id == Guid.Empty || update.Sequence is <= 0 or > 9_007_199_254_740_991 ||
            update.StartedAtUtc < now - SessionLifetime || update.StartedAtUtc > now.AddMinutes(5) ||
            update.State is not ("running" or "paused" or "finished") ||
            update.ElapsedSeconds is not (>= 0 and <= 8 * 24 * 60 * 60) ||
            update.PowerWatts is not (null or (>= 0 and <= 20000)) || !ValidTargetWatts(update.TargetWatts) ||
            update.CadenceRpm is not (null or (>= 0 and <= 300)) ||
            update.Plan is { } suppliedPlan && !suppliedPlan.IsValid())
            return 400;

        lock (gate)
        {
            Refresh(now);
            var exists = sessions.TryGetValue(id, out var entry);
            if (entry is not null && entry.Owner != owner) return 403;
            if (entry is not null && entry.StartedAtUtc != update.StartedAtUtc) return 409;
            if (entry?.Ended == true || update.Sequence <= entry?.Latest?.Sequence) return 204;

            var finished = update.State == "finished";
            entry ??= new Entry(owner, update.StartedAtUtc);
            var plan = entry.Plan ?? update.Plan;
            if (!finished && plan is null) return 404;
            if (!finished && !ValidProgress(update, plan!)) return 400;
            var previous = entry.Latest;
            if (update.ElapsedSeconds < previous?.ElapsedSeconds) return 409;
            if (!exists && (sessions.Count >= MaximumSessions ||
                sessions.Values.Count(other => other.Owner == owner) >= 128)) return 429;

            if (!finished && entry.Plan is null && sessions.Values.Count(other => other.Plan is not null) >= MaximumTraces)
            {
                var old = sessions.Values.Where(other => other.Plan is not null && !other.Listed)
                    .MinBy(other => other.LastSeenUtc);
                if (old is null) return 429;
                ReleaseTrace(old);
            }

            sessions[id] = entry;
            entry.CheerCount = Math.Max(entry.CheerCount, cheerCount);
            entry.LastSeenUtc = now;
            if (finished)
            {
                End(entry);
                return 204;
            }

            if (entry.Plan is null)
            {
                entry.RiderName = riderName;
                entry.AvatarVersion = avatarVersion;
                entry.Friends = friends;
            }
            entry.WatchChannel ??= Guid.NewGuid();
            entry.Withdrawn = false;
            entry.Plan = plan;
            var point = update.State == "running" &&
                (previous?.State != "running" || update.ElapsedSeconds > previous.ElapsedSeconds)
                ? new LivePowerPoint(update.Sequence, update.ElapsedSeconds, update.PowerWatts,
                    previous?.State != "running" || previous.PowerWatts is null ||
                    now - previous.UpdatedAtUtc > TimeSpan.FromSeconds(6) ||
                    update.ElapsedSeconds - previous.ElapsedSeconds > 6)
                : null;
            var frame = new LiveRideFrame(update.Sequence, update.State, update.ElapsedSeconds,
                update.PowerWatts, update.TargetWatts, update.Interval, now, point, update.CadenceRpm);
            entry.Latest = frame;
            entry.Listed = true;
            if (point is not null) AppendSample(entry.Trace, point);
            if (entry.Pending.Count == 32)
            {
                entry.Pending.Clear();
                if (point is not null) frame = frame with { Point = point with { BreakBefore = true } };
            }
            entry.Pending.Add(frame);
            revision++;
            return 204;
        }
    }

    private void End(Entry entry)
    {
        entry.EndPending = !entry.Withdrawn;
        entry.Ended = true;
        if (entry.Listed) revision++;
        entry.Listed = false;
        entry.Latest = null;
        entry.RiderName = "";
        ReleaseTrace(entry);
    }

    internal IReadOnlyList<WatchWithdrawal> Withdraw(string owner)
    {
        lock (gate)
        {
            var withdrawn = new List<WatchWithdrawal>();
            foreach (var (id, entry) in sessions)
            {
                if (entry.Owner != owner || entry.Withdrawn) continue;
                if (entry.Watchers.Count > 0) withdrawn.Add(new(id, entry.Watchers.Keys.ToArray()));
                entry.WatchChannel = null;
                entry.Withdrawn = true;
                entry.EndPending = false;
                if (entry.Listed) revision++;
                entry.Listed = false;
                entry.Watchers.Clear();
                entry.RiderName = "";
                entry.Latest = null;
                ReleaseTrace(entry);
            }
            return withdrawn;
        }
    }

    internal IReadOnlyList<WatchWithdrawal> ChangeFriendship(string first, string second, bool accepted)
    {
        lock (gate)
        {
            var withdrawn = new List<WatchWithdrawal>();
            foreach (var (id, entry) in sessions)
            {
                if (entry.Friends is not { } friends || entry.Withdrawn ||
                    (entry.Owner != first && entry.Owner != second)) continue;
                var viewer = entry.Owner == first ? second : first;
                var changed = accepted ? friends.Add(viewer) : friends.Remove(viewer);
                if (changed && entry.Listed) revision++;
                if (accepted) continue;
                var connections = entry.Watchers.Where(watch => watch.Value == viewer).Select(watch => watch.Key).ToArray();
                foreach (var connection in connections) entry.Watchers.Remove(connection);
                if (connections.Length > 0) withdrawn.Add(new(id, connections));
            }
            return withdrawn;
        }
    }

    internal string[] WatchConnections(Guid id)
    {
        lock (gate)
            return sessions.TryGetValue(id, out var entry) ? entry.Watchers.Keys.ToArray() : [];
    }

    internal Guid? WatchChannel(Guid id)
    {
        lock (gate)
            return sessions.TryGetValue(id, out var entry) ? entry.WatchChannel : null;
    }

    internal void Seal(Guid id, string owner, DateTimeOffset startedAtUtc, int cheerCount)
    {
        lock (gate)
        {
            Refresh(clock.GetUtcNow());
            if (sessions.TryGetValue(id, out var entry) && entry.Owner == owner &&
                entry.StartedAtUtc == startedAtUtc)
            {
                entry.CheerCount = Math.Max(entry.CheerCount, cheerCount);
                if (!entry.Ended) End(entry);
            }
        }
    }

    internal (string Owner, DateTimeOffset StartedAtUtc)? CheerableRide(Guid id, string connectionId, string viewer)
    {
        lock (gate)
        {
            var now = clock.GetUtcNow();
            return sessions.TryGetValue(id, out var entry) && entry.Listed &&
                !entry.Ended && entry.StartedAtUtc >= now - SessionLifetime &&
                now - entry.LastSeenUtc < CheerLiveness && entry.Owner != viewer &&
                CanSee(entry, viewer) &&
                entry.Watchers.TryGetValue(connectionId, out var account) && account == viewer
                ? (entry.Owner, entry.StartedAtUtc) : null;
        }
    }

    internal void SetCheerCount(Guid id, int total)
    {
        lock (gate)
        {
            if (sessions.TryGetValue(id, out var entry))
                entry.CheerCount = Math.Max(entry.CheerCount, total);
        }
    }

    internal int? RiderCheerCount(Guid id, string owner)
    {
        lock (gate)
        {
            return sessions.TryGetValue(id, out var entry) && entry.Owner == owner
                ? entry.CheerCount : null;
        }
    }

    private static bool ValidProgress(RideUpdate update, RidePlan plan)
    {
        if (plan.Segments is not { } segments) return update.TargetWatts is null && update.Interval is null;
        if (update.Interval is not { } interval || interval.Count != segments.Length ||
            interval.Index < 1 || interval.Index > interval.Count) return false;
        if (interval.Name is { Length: > 160 } ||
            interval.PowerTarget is { } power && !ValidPowerTarget(power) ||
            interval.CadenceTarget is { } cadence && (cadence.Unit != "rpm" || !cadence.IsValid(1_000_000)))
            return false;
        var end = segments[interval.Index - 1].EndSeconds;
        var start = interval.Index == 1 ? 0 : segments[interval.Index - 2].EndSeconds;
        return update.ElapsedSeconds >= start && update.ElapsedSeconds <= end &&
            interval.RemainingSeconds >= 0 && Math.Abs(end - update.ElapsedSeconds - interval.RemainingSeconds) < 0.1;
    }

    private static bool ValidPowerTarget(RideTarget target) => target.Unit switch
    {
        "watts" => target.IsValid(MaximumTargetWatts),
        "ftp" => target.IsValid(15_000),
        _ => false
    };

    private static void AppendSample(List<LivePowerPoint> trace, LivePowerPoint point)
    {
        if (trace.Count == MaximumSamples)
        {
            // Keep the full time span, carrying gaps across every pair of compacted samples.
            for (int read = 3, write = 2; read < trace.Count; read += 2, write++)
            {
                var skipped = trace[read - 1];
                var sample = trace[read];
                trace[write] = sample with
                {
                    BreakBefore = sample.BreakBefore || skipped.BreakBefore || skipped.PowerWatts is null
                };
            }
            trace.RemoveRange(MaximumSamples / 2 + 1, MaximumSamples / 2 - 1);
        }
        trace.Add(point);
    }

    private static void ReleaseTrace(Entry entry)
    {
        entry.Plan = null;
        entry.AvatarVersion = null;
        entry.Trace.Clear();
        entry.Trace.TrimExcess();
        entry.Pending.Clear();
    }

    private void Refresh(DateTimeOffset now)
    {
        foreach (var (id, entry) in sessions)
        {
            if (entry.StartedAtUtc < now - SessionLifetime)
            {
                if (entry.Listed) revision++;
                sessions.Remove(id);
                continue;
            }
            if (entry.Listed && now - entry.LastSeenUtc >= Liveness)
            {
                entry.Listed = false;
                revision++;
            }
            if (!entry.Listed && now - entry.LastSeenUtc >= TimeSpan.FromMinutes(30) && entry.Plan is not null)
                ReleaseTrace(entry);
        }
    }

    private static LiveRideRow Row(Guid id, Entry entry) =>
        new(id, entry.RiderName, entry.Plan?.WorkoutName, entry.Latest!.State, entry.Latest.ElapsedSeconds, entry.AvatarVersion);

    private static bool CanSee(Entry entry, string? viewer) =>
        entry.Friends is null || viewer is not null && (entry.Owner == viewer || entry.Friends.Contains(viewer));

    internal string? ListedAvatarOwner(Guid id, Guid version, string? viewer = null)
    {
        lock (gate)
        {
            Refresh(clock.GetUtcNow());
            return sessions.TryGetValue(id, out var entry) && entry.Listed && entry.AvatarVersion == version && CanSee(entry, viewer)
                ? entry.Owner : null;
        }
    }

    private LiveRideList ReadList(string? viewer, IReadOnlySet<string>? friends = null) => new(revision, sessions
        .Where(pair => pair.Value.Listed && CanSee(pair.Value, viewer) &&
            (friends is null || friends.Contains(pair.Value.Owner)))
        .OrderBy(pair => pair.Value.StartedAtUtc).Select(pair => Row(pair.Key, pair.Value)).ToArray());

    internal LiveRideList Subscribe(string connectionId, string viewer)
    {
        lock (gate)
        {
            listSubscribers[connectionId] = viewer;
            return List(viewer);
        }
    }

    internal void Unsubscribe(string connectionId)
    {
        lock (gate) listSubscribers.Remove(connectionId);
    }

    internal LiveRideList List(string? viewer = null, IReadOnlySet<string>? friends = null)
    {
        lock (gate)
        {
            Refresh(clock.GetUtcNow());
            return ReadList(viewer, friends);
        }
    }

    internal LiveRideSnapshot? Watch(Guid id, string? viewer = null)
    {
        lock (gate)
        {
            Refresh(clock.GetUtcNow());
            if (!sessions.TryGetValue(id, out var entry) || entry.Withdrawn || !CanSee(entry, viewer)) return null;
            if (entry.Ended) return new(null, null, null, [], true, entry.CheerCount);
            return entry.Plan is null ? null :
                new(Row(id, entry), entry.Latest, entry.Plan.Segments, entry.Trace.ToArray(),
                    false, entry.CheerCount, viewer is not null && entry.Owner != viewer);
        }
    }

    internal void AddWatcher(Guid id, string connectionId, string viewer, CancellationToken disconnected = default)
    {
        lock (gate)
        {
            if (!disconnected.IsCancellationRequested && sessions.TryGetValue(id, out var entry) &&
                !entry.Ended && !entry.Withdrawn && CanSee(entry, viewer))
                entry.Watchers[connectionId] = viewer;
        }
    }

    internal void RemoveWatcher(Guid id, string connectionId)
    {
        lock (gate)
        {
            if (sessions.TryGetValue(id, out var entry))
                entry.Watchers.Remove(connectionId);
        }
    }

    internal int? WatcherCount(Guid id, string owner)
    {
        lock (gate)
        {
            return sessions.TryGetValue(id, out var entry) && entry.Owner == owner && entry.Listed
                ? entry.Watchers.Values.Where(viewer => viewer != owner).Distinct().Count() : null;
        }
    }

    private List<LiveListDelivery> ListDeliveries()
    {
        var restrictedViewers = new HashSet<string>(StringComparer.Ordinal);
        foreach (var entry in sessions.Values)
        {
            if (!entry.Listed || entry.Friends is not { } friends) continue;
            restrictedViewers.Add(entry.Owner);
            restrictedViewers.UnionWith(friends);
        }
        return listSubscribers.GroupBy(subscriber => restrictedViewers.Contains(subscriber.Value) ? subscriber.Value : null)
            .Select(group => new LiveListDelivery(ReadList(group.Key), group.Select(subscriber => subscriber.Key).ToArray()))
            .ToList();
    }

    internal (List<LiveListDelivery> Lists, List<LiveBatchDelivery> Batches) Drain()
    {
        lock (gate)
        {
            Refresh(clock.GetUtcNow());
            var lists = sentRevision != revision ? ListDeliveries() : [];
            sentRevision = revision;
            List<LiveBatchDelivery> batches = [];
            foreach (var (id, entry) in sessions)
            {
                if (entry.EndPending || entry.Pending.Count > 0)
                    batches.Add(new(new(id, entry.Pending.ToArray(), entry.EndPending, entry.CheerCount), entry.Watchers.Keys.ToArray()));
                if (entry.EndPending) entry.Watchers.Clear();
                entry.Pending.Clear();
                entry.EndPending = false;
            }
            return (lists, batches);
        }
    }
}

internal sealed record WatchWithdrawal(Guid Id, string[] Connections);
internal sealed record LiveListDelivery(LiveRideList List, string[] Connections);
internal sealed record LiveBatchDelivery(LiveRideBatch Batch, string[] Connections);

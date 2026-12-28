using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace CoreGrind.Core.Workouts;

public static class WorkoutRules
{
    public const int MaximumOccurrences = 10000;
    public const int MaximumSeconds = 604800;
    public const int MaximumAuthoredPrompts = 4096;
    public const int MaximumTags = 64;
    public const int MaximumTagCharacters = 160;
    public const int MaximumRequires = 32;
    public const int MaximumExtensions = 64;
    public const int MaximumExtensionNameCharacters = 120;
    public const int MaximumGradePoints = 3600;
    public const double MaximumGradePercent = 25;
    private static readonly Regex ExtensionNamePattern = new(@"\A[a-z0-9]+(\.[a-z0-9-]+)+\z", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public static bool IsExtensionName(string? name) =>
        name is { Length: > 0 and <= MaximumExtensionNameCharacters } && ExtensionNamePattern.IsMatch(name);
    public static string TrimText(string value)
    {
        var first = 0; var last = value.Length;
        static bool Space(char c) => char.IsWhiteSpace(c) || c == '\uFEFF';
        while (first < last && Space(value[first])) first++;
        while (last > first && Space(value[last - 1])) last--;
        return value[first..last];
    }
    public static string NormalizeName(string name)
    {
        if (name.Contains('\0')) throw new ArgumentException("Null characters are not supported.");
        return TrimText(name).Normalize(NormalizationForm.FormC).ToUpperInvariant();
    }

    public static List<WorkoutIssue> Validate(WorkoutDocument d) =>
        Validate(d, new HashSet<string>(StringComparer.Ordinal));

    /// <param name="supportedExtensions">Namespaced capabilities understood by this reader.</param>
    public static List<WorkoutIssue> Validate(WorkoutDocument d, IReadOnlySet<string>? supportedExtensions)
    {
        var issues = new List<WorkoutIssue>();
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var definitions = new Dictionary<string, BlockDefinition>(StringComparer.OrdinalIgnoreCase);
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var intervals = new Dictionary<string, WorkoutStep>(StringComparer.OrdinalIgnoreCase);
        var promptCount = 0;
        var informationalGrade = false;
        void Error(string path, string message) => issues.Add(new(path, message));
        void Extensions(Dictionary<string, JsonElement>? extensions, string path)
        {
            if (extensions is null) return;
            if (extensions.Count > MaximumExtensions) { Error(path, $"Use at most {MaximumExtensions} extensions."); return; }
            foreach (var (name, value) in extensions)
            {
                if (!IsExtensionName(name)) Error($"{path}.{name}", "Extension names are lowercase and namespaced, for example coregrind.fan.");
                else if (value.ValueKind != JsonValueKind.Object) Error($"{path}.{name}", "An extension value must be a JSON object.");
            }
        }
        void Grade(WorkoutStep s, string path)
        {
            if (s.GradeProfile is not { } grade) return;
            var g = path + ".gradeProfile";
            if (grade.Interpolation is not ("step" or "linear")) Error(g + ".interpolation", "Use step or linear.");
            if (grade.Points is not { Length: >= 1 and <= MaximumGradePoints } points)
            {
                Error(g + ".points", $"Supply 1 to {MaximumGradePoints} grade points.");
                return;
            }
            if (d.SimulationMode != "on") informationalGrade = true;
            double previous = -1;
            for (var index = 0; index < points.Length; index++)
            {
                var point = points[index]; var q = $"{g}.points[{index}]";
                if (point is null) { Error(q, "A grade point is required."); continue; }
                if (!Number(point.Percent, -MaximumGradePercent, MaximumGradePercent))
                    Error(q + ".percent", $"Use a grade from -{MaximumGradePercent} to {MaximumGradePercent} percent.");
                if (!Number(point.OffsetSeconds, 0, MaximumSeconds)) { Error(q + ".offsetSeconds", "Use a finite offset in seconds."); continue; }
                var offset = point.OffsetSeconds!.Value;
                if (index == 0 && offset != 0) Error(q + ".offsetSeconds", "The first grade point starts at offset 0.");
                else if (index > 0 && offset <= previous) Error(q + ".offsetSeconds", "Grade point offsets must strictly increase.");
                if (s.DurationSeconds is double duration && offset >= duration)
                    Error(q + ".offsetSeconds", "Grade points must start before the interval ends.");
                previous = offset;
            }
        }
        void Text(string? value, string path, int max, bool required = false)
        {
            if (value is null ? required : value.Length > max || (required && TrimText(value).Length == 0))
                Error(path, required ? $"Enter text between 1 and {max} characters." : $"Use at most {max} characters.");
            if (value is not null)
            {
                if (value.Contains('\0')) Error(path, "Text cannot contain null characters.");
                try { if (value.Normalize(NormalizationForm.FormC).Length > max) Error(path, $"Normalized text must not exceed {max} characters."); }
                catch (ArgumentException) { Error(path, "Text contains invalid Unicode."); }
            }
        }
        void Id(string? id, string path)
        {
            if (!Guid.TryParseExact(id, "D", out _) || !ids.Add(id!))
                Error(path, "Use a unique UUID for every local definition, interval, instance and message.");
        }
        bool Number(double? x, double min, double max) => x.HasValue && double.IsFinite(x.Value) && x >= min && x <= max;
        void Tolerance(TargetTolerance? t, string p)
        {
            if (t is null) return;
            if ((t.PowerWatts.HasValue && !Number(t.PowerWatts, 0, 1000000)) ||
                (t.PowerRatio.HasValue && !Number(t.PowerRatio, 0, 10000)) ||
                (t.CadenceRpm.HasValue && !Number(t.CadenceRpm, 0, 1000000)))
                Error(p, "Tolerance values must be finite and nonnegative within technical limits.");
        }
        bool Target(TargetShape? t, string p, bool power)
        {
            if (t is null) return false;
            if (power ? t.Unit is not ("ftp" or "watts") : t.Unit is not null)
                Error(p, power ? "Power unit must be ftp or watts." : "Cadence is always RPM; omit unit.");
            var fixedShape = t.Target.HasValue && t.Minimum is null && t.Maximum is null && t.Start is null && t.End is null;
            var range = t.Minimum.HasValue && t.Maximum.HasValue && t.Target is null && t.Start is null && t.End is null;
            var ramp = t.Start.HasValue && t.End.HasValue && t.Target is null && t.Minimum is null && t.Maximum is null;
            if (!fixedShape && !range && !ramp) Error(p, "Choose exactly one fixed, minimum/maximum or start/end target.");
            var max = power && t.Unit == "ftp" ? 10000 : 1000000;
            foreach (var value in new[] { t.Target, t.Minimum, t.Maximum, t.Start, t.End })
                if (value.HasValue && !Number(value, 0, max)) Error(p, "Targets must be finite and nonnegative within technical limits.");
            if (range && t.Minimum > t.Maximum) Error(p, "Minimum cannot exceed maximum.");
            var high = new[] { t.Target, t.Minimum, t.Maximum, t.Start, t.End }.Where(v => v.HasValue).Max();
            if (high > (power ? t.Unit == "ftp" ? 2 : 1500 : 180))
                issues.Add(new(p, "This target is unusually high. Check the value and units.", "warning"));
            return ramp;
        }
        void Interval(WorkoutStep? s, string p)
        {
            if (s is null) { Error(p, "An interval is required."); return; }
            Id(s.Id, p + ".id");
            if (s.Id is not null) intervals.TryAdd(s.Id, s);
            Text(s.Name, p + ".name", 160, true);
            Text(s.Description, p + ".description", 8000);
            if (s.Type is not ("steady" or "ramp" or "freeRide")) Error(p + ".type", "Only ordinary intervals are allowed here; nesting is not supported.");
            if (s.ErgMode is not (null or "on" or "off") || s.ErgMode == "on" && s.Power is null)
                Error(p + ".ergMode", "ERG on requires a power target. Use on or off.");
            if (s.HeartRateLimit is { } heartRateLimit)
            {
                var h = p + ".heartRateLimit";
                if (s.Type != "steady" || s.Power is null || s.ErgMode != "on")
                    Error(h, "A heart-rate limit needs a steady interval with a power target and ERG on.");
                if (heartRateLimit.Unit is not ("sessionMaximum" or "bpm")) Error(h + ".unit", "Use sessionMaximum or bpm.");
                else if (heartRateLimit.Unit == "sessionMaximum" ? !Number(heartRateLimit.Maximum, 0.5, 1) : !Number(heartRateLimit.Maximum, 40, 240))
                    Error(h + ".maximum", heartRateLimit.Unit == "sessionMaximum" ? "Use a ratio from 0.5 to 1." : "Use 40 to 240 bpm.");
            }
            if (s.NameMode is not (null or "auto" or "manual")) Error(p + ".nameMode", "Use auto or manual.");
            if (!Number(s.DurationSeconds, 1, MaximumSeconds) || s.DurationSeconds != Math.Truncate(s.DurationSeconds ?? 0))
                Error(p + ".durationSeconds", "Use whole seconds from 1 to 604800.");
            else if (s.DurationSeconds < 5) issues.Add(new(p + ".durationSeconds", "This interval is very short.", "warning"));
            if (s.BlockRef is not null || s.RepeatCount is not null || s.RecoveryBetweenRepetitions is not null)
                Error(p, "Interval cannot contain block-instance fields.");
            var powerRamp = Target(s.Power, p + ".power", true);
            var cadenceRamp = Target(s.CadenceRpm, p + ".cadenceRpm", false);
            if (s.Type == "steady" && powerRamp) Error(p + ".power", "Use a ramp interval for ramped power.");
            if (s.Type == "ramp" && !powerRamp && !cadenceRamp) Error(p, "A ramp needs ramped power or cadence.");
            if (s.Type == "steady" && s.Power is null && s.CadenceRpm is null && s.GradeProfile is null) Error(p, "Add a power, cadence or grade target or choose free ride.");
            if (s.Type == "freeRide" && (s.ErgMode is not null || s.Power is not null || s.CadenceRpm is not null || s.Prompts is { Length: > 0 } || s.Tolerance is not null || s.GradeProfile is not null))
                Error(p, "Free ride has no prescribed targets, grade, tolerances or coaching messages.");
            else Grade(s, p);
            Extensions(s.Extensions, p + ".extensions");
            Tolerance(s.Tolerance, p + ".tolerance");
            var prompts = s.Prompts ?? [];
            promptCount += prompts.Length;
            if (prompts.Length > MaximumAuthoredPrompts) { Error(p + ".prompts", "The workout exceeds the 4,096-message document budget."); return; }
            var previous = new List<(double Start, double End)>();
            var overlapping = false;
            for (var i = 0; i < prompts.Length; i++)
            {
                var prompt = prompts[i]; var q = $"{p}.prompts[{i}]";
                if (prompt is null) { Error(q, "A message is required."); continue; }
                Id(prompt.Id, q + ".id"); Text(prompt.Text, q + ".text", 2000, true);
                if (prompt.Anchor is not ("start" or "end")) Error(q + ".anchor", "Use start or end.");
                var duration = s.DurationSeconds ?? 0;
                var start = prompt.Anchor == "end" ? duration - (prompt.OffsetSeconds ?? -1) : prompt.OffsetSeconds ?? -1;
                var display = prompt.DisplayDurationSeconds ?? 10;
                if (!Number(prompt.OffsetSeconds, 0, duration) || start < 0 || start >= duration ||
                    !Number(display, 1, duration) || start + display > duration ||
                    (prompt.CountdownDurationSeconds.HasValue && (!Number(prompt.CountdownDurationSeconds, 1, duration) || start + prompt.CountdownDurationSeconds > duration)))
                    Error(q, "Message timing, display and countdown must fit inside the interval.");
                if (!overlapping && previous.Any(v => start < v.End && start + display > v.Start))
                    overlapping = true;
                previous.Add((start, start + display));
            }
            if (overlapping)
                issues.Add(new(p + ".prompts", "Some messages overlap; the latest due message wins, then saved order for ties.", "warning"));
        }
        if (d.SchemaVersion != 2) Error("schemaVersion", "Only the flat CoreGrind schema version 2 is supported.");
        if (d.DocumentType is not ("workout" or "block")) Error("documentType", "Choose workout or block.");
        if (d.DisableIntensityChange is not null && d.DocumentType != "workout")
            Error("disableIntensityChange", "Use a boolean on a workout.");
        if (d.SimulationMode is not (null or "on" or "off")) Error("simulationMode", "Use on or off.");
        else if (d.SimulationMode is not null && d.DocumentType != "workout") Error("simulationMode", "Simulation mode belongs to a workout.");
        if (d.Requires is { } requires)
        {
            if (requires.Length > MaximumRequires) Error("requires", $"List at most {MaximumRequires} required extensions.");
            else
            {
                var required = new HashSet<string>(StringComparer.Ordinal);
                for (var index = 0; index < requires.Length; index++)
                {
                    var name = requires[index];
                    if (!IsExtensionName(name) || !required.Add(name!)) Error($"requires[{index}]", "Use unique namespaced extension names.");
                    else if (supportedExtensions is not null && !supportedExtensions.Contains(name!))
                        Error($"requires[{index}]", $"The required extension {name} is not supported.");
                }
            }
        }
        Extensions(d.Extensions, "extensions");
        if (d.CoreGrindFtpTest is { } test)
        {
            // Scored interval counts per protocol: the ramps have 28 steps; a power profile scores 1 to 28 efforts.
            (int Minimum, int Maximum)? count = test.ProtocolId switch
            {
                "ftp-ramp" or "baseline" => (28, 28),
                "ftp-20-minute" => (1, 1),
                "power-profile" => (1, 28),
                _ => null,
            };
            if (d.DocumentType != "workout" || test.ProtocolVersion != 1 || count is not { } scoredCount ||
                test.ScoredIntervalIds is null || test.ScoredIntervalIds.Length < scoredCount.Minimum ||
                test.ScoredIntervalIds.Length > scoredCount.Maximum ||
                test.ScoredIntervalIds.Distinct(StringComparer.OrdinalIgnoreCase).Count() != test.ScoredIntervalIds.Length ||
                test.ScoredIntervalIds.Any(value => !Guid.TryParseExact(value, "D", out _)) ||
                test.EndRampOnPedalStop is not null && (test.ProtocolId is not ("ftp-ramp" or "baseline") || test.EndRampOnPedalStop != true) ||
                (test.ProtocolId == "baseline") != (test.HeartRateIntervalId is not null) ||
                test.HeartRateIntervalId is not null && !Guid.TryParseExact(test.HeartRateIntervalId, "D", out _))
                Error("coreGrindFtpTest", "Invalid FTP test protocol.");
        }
        if (d.Sport != "cycling") Error("sport", "Only cycling is supported.");
        Text(d.Name, "name", 160, true); Text(d.Description, "description", 8000); Tolerance(d.Tolerance, "tolerance");
        if (d.Tags is { } tags)
        {
            if (tags.Length > MaximumTags) Error("tags", $"Supply at most {MaximumTags} tags in an array.");
            else for (var index = 0; index < tags.Length; index++)
                Text(tags[index], $"tags[{index}]", MaximumTagCharacters, true);
        }
        var defs = d.BlockDefinitions ?? []; var sequence = d.Sequence ?? [];
        if (d.BlockDefinitions is null || defs.Length > 128) Error("blockDefinitions", "Supply at most 128 block definitions.");
        if (d.Sequence is null || sequence.Length is < 1 or > 2048) Error("sequence", "Supply 1 to 2048 top-level intervals or instances.");
        if (defs.Length > 128 || sequence.Length > 2048) return issues;
        for (var i = 0; i < defs.Length; i++)
        {
            var b = defs[i]; var p = $"blockDefinitions[{i}]";
            if (b is null) { Error(p, "A block definition is required."); continue; }
            Id(b.Id, p + ".id"); Text(b.Name, p + ".name", 160, true);
            if (b.Id is not null) definitions.TryAdd(b.Id, b);
            if (b.Intervals is null || b.Intervals.Length is < 1 or > 2048) Error(p, "A block needs 1 to 2048 ordinary intervals.");
            else for (var j = 0; j < b.Intervals.Length; j++) Interval(b.Intervals[j], $"{p}.intervals[{j}]");
        }
        double occurrences = 0, seconds = 0, expandedPrompts = 0;
        for (var i = 0; i < sequence.Length; i++)
        {
            var s = sequence[i]; var p = $"sequence[{i}]";
            if (s is null) { Error(p, "An interval or block instance is required."); continue; }
            if (s.Type != "block") { Interval(s, p); occurrences++; seconds += s.DurationSeconds ?? 0; expandedPrompts += s.Prompts?.Length ?? 0; continue; }
            Id(s.Id, p + ".id");
            if (s.Name is not null || s.NameMode is not null || s.Description is not null || s.DurationSeconds is not null || s.Power is not null || s.CadenceRpm is not null || s.Prompts is not null || s.Tolerance is not null || s.GradeProfile is not null || s.Extensions is not null)
                Error(p, "An instance contains only id, type, blockRef, repeatCount and optional recovery.");
            if (s.ErgMode is not null) Error(p + ".ergMode", "ERG mode belongs to intervals.");
            if (!Number(s.RepeatCount, 1, 1000) || s.RepeatCount != Math.Truncate(s.RepeatCount ?? 0)) Error(p + ".repeatCount", "Use a whole repeat count from 1 to 1000.");
            if (s.RecoveryBetweenRepetitions is not null) Interval(s.RecoveryBetweenRepetitions, p + ".recoveryBetweenRepetitions");
            if (s.BlockRef is null || !definitions.TryGetValue(s.BlockRef, out var b)) { Error(p + ".blockRef", "The referenced local definition does not exist."); continue; }
            used.Add(s.BlockRef);
            var repeats = s.RepeatCount ?? 0; var recoveryCount = s.RecoveryBetweenRepetitions is null ? 0 : Math.Max(0, repeats - 1);
            occurrences += (b.Intervals?.Length ?? 0) * repeats + recoveryCount;
            seconds += (b.Intervals?.Where(v => v is not null).Sum(v => v.DurationSeconds ?? 0) ?? 0) * repeats + (s.RecoveryBetweenRepetitions?.DurationSeconds ?? 0) * recoveryCount;
            expandedPrompts += (b.Intervals?.Where(v => v is not null).Sum(v => v.Prompts?.Length ?? 0) ?? 0) * repeats + (s.RecoveryBetweenRepetitions?.Prompts?.Length ?? 0) * recoveryCount;
        }
        if (defs.Any(b => b?.Id is not null && !used.Contains(b.Id))) Error("blockDefinitions", "Remove unused definitions before saving.");
        if (d.DocumentType == "block" && (defs.Length != 1 || sequence.Length != 1 || sequence[0]?.Type != "block"))
            Error("sequence", "A saved block contains one definition and one instance with its default repeat/recovery settings.");
        if (ids.Count > 8192 || promptCount > MaximumAuthoredPrompts || occurrences > MaximumOccurrences || expandedPrompts > 50000 || !double.IsFinite(seconds) || seconds > MaximumSeconds)
            Error("sequence", "Document exceeds ID, message, expansion or seven-day timeline limits.");
        if (d.CoreGrindFtpTest is { ProtocolId: "baseline" or "power-profile", ScoredIntervalIds: { } scoredIds } marker &&
            issues.All(issue => issue.Path != "coreGrindFtpTest") &&
            (scoredIds.Any(value => !intervals.ContainsKey(value)) ||
             marker.HeartRateIntervalId is { } heartRateId && (!intervals.TryGetValue(heartRateId, out var heartRateStep) ||
                heartRateStep.HeartRateLimit is null || scoredIds.Contains(heartRateId, StringComparer.OrdinalIgnoreCase))))
            Error("coreGrindFtpTest", "The test refers to intervals that are missing or unsuitable.");
        if (informationalGrade)
            issues.Add(new("simulationMode", "Simulation is off, so grade profiles are shown as information only.", "warning"));
        return issues;
    }
}

using System.Text.Json;
using CoreGrind.Core.Workouts;

namespace CoreGrind.Core.Tests;

public sealed class WorkoutSchemaTests
{
    private const string GradeWorkout = """
        {
          "schemaVersion": 2,
          "documentType": "workout",
          "name": "Rolling climbs",
          "sport": "cycling",
          "simulationMode": "on",
          "extensions": { "example.fan": { "speedPercent": 60 } },
          "blockDefinitions": [],
          "sequence": [{
            "id": "5b0e9a52-4f0f-4b6e-9a51-1f8a6d4c2a02",
            "type": "steady",
            "name": "Climb",
            "durationSeconds": 480,
            "ergMode": "on",
            "power": { "unit": "ftp", "minimum": 0.85, "maximum": 0.92 },
            "gradeProfile": {
              "interpolation": "linear",
              "points": [
                { "offsetSeconds": 0, "percent": 2 },
                { "offsetSeconds": 120, "percent": 6 },
                { "offsetSeconds": 450, "percent": 3 }
              ]
            },
            "extensions": { "example.interval": { "note": "preserve this" } }
          }]
        }
        """;

    [Fact]
    public void Hub_grade_profiles_and_optional_extensions_are_preserved()
    {
        var document = WorkoutJson.Read(GradeWorkout)!;
        var issues = WorkoutRules.Validate(document);
        Assert.DoesNotContain(issues, issue => issue.Severity == "error");

        var compiled = WorkoutCompiler.Compile(document);
        Assert.Equal(480, compiled.DurationSeconds);
        Assert.Equal(3, compiled.Occurrences[0].Interval.GradeProfile!.Points!.Length);

        var saved = WorkoutJson.Write(document);
        using var json = JsonDocument.Parse(saved);
        Assert.Equal("on", json.RootElement.GetProperty("simulationMode").GetString());
        Assert.Equal(60, json.RootElement.GetProperty("extensions").GetProperty("example.fan").GetProperty("speedPercent").GetInt32());
        Assert.Equal("preserve this", json.RootElement.GetProperty("sequence")[0]
            .GetProperty("extensions").GetProperty("example.interval").GetProperty("note").GetString());
    }

    [Fact]
    public void Grade_points_must_start_at_zero_increase_and_fit_the_interval()
    {
        var document = WorkoutJson.Read(GradeWorkout)!;
        var bad = document.Sequence![0] with
        {
            GradeProfile = document.Sequence[0].GradeProfile! with
            {
                Points =
                [
                    new(0, 2),
                    new(0, 4),
                    new(480, 1),
                ],
            },
        };
        var invalid = document with { Sequence = [bad] };
        var paths = WorkoutRules.Validate(invalid)
            .Where(issue => issue.Severity == "error")
            .Select(issue => issue.Path)
            .ToArray();

        Assert.Contains("sequence[0].gradeProfile.points[1].offsetSeconds", paths);
        Assert.Contains("sequence[0].gradeProfile.points[2].offsetSeconds", paths);
    }

    [Fact]
    public void Unknown_required_extensions_are_rejected()
    {
        var document = WorkoutJson.Read(GradeWorkout)! with
        {
            Requires = ["example.grade-control"],
        };

        Assert.Contains(
            WorkoutRules.Validate(document),
            issue => issue.Path == "requires[0]" && issue.Severity == "error");
        Assert.DoesNotContain(
            WorkoutRules.Validate(document, new HashSet<string> { "example.grade-control" }),
            issue => issue.Path == "requires[0]" && issue.Severity == "error");
    }

    private static string BaselineTest(Action<System.Text.Json.Nodes.JsonObject>? change = null)
    {
        static string Id(int n) => $"00000000-0000-4000-8000-{n:D12}";
        var sequence = new System.Text.Json.Nodes.JsonArray();
        for (var i = 0; i < 28; i++)
            sequence.Add(new System.Text.Json.Nodes.JsonObject
            {
                ["id"] = Id(i + 1), ["type"] = "steady", ["name"] = $"Ramp {i + 1}", ["durationSeconds"] = 60, ["ergMode"] = "on",
                ["power"] = new System.Text.Json.Nodes.JsonObject { ["unit"] = "watts", ["target"] = 100 + 20 * i },
            });
        sequence.Add(new System.Text.Json.Nodes.JsonObject
        {
            ["id"] = Id(100), ["type"] = "steady", ["name"] = "Heart-rate limited", ["durationSeconds"] = 1200, ["ergMode"] = "on",
            ["power"] = new System.Text.Json.Nodes.JsonObject { ["unit"] = "ftp", ["target"] = 0.7 },
            ["heartRateLimit"] = new System.Text.Json.Nodes.JsonObject { ["unit"] = "sessionMaximum", ["maximum"] = 0.9 },
        });
        var document = new System.Text.Json.Nodes.JsonObject
        {
            ["schemaVersion"] = 2, ["documentType"] = "workout", ["name"] = "Baseline", ["sport"] = "cycling",
            ["blockDefinitions"] = new System.Text.Json.Nodes.JsonArray(), ["sequence"] = sequence,
            ["coreGrindFtpTest"] = new System.Text.Json.Nodes.JsonObject
            {
                ["protocolId"] = "baseline", ["protocolVersion"] = 1,
                ["scoredIntervalIds"] = new System.Text.Json.Nodes.JsonArray(Enumerable.Range(1, 28).Select(n => (System.Text.Json.Nodes.JsonNode)Id(n)).ToArray()),
                ["endRampOnPedalStop"] = true, ["heartRateIntervalId"] = Id(100),
            },
        };
        change?.Invoke(document);
        return document.ToJsonString();
    }

    private static string[] Errors(string json) =>
        WorkoutRules.Validate(WorkoutJson.Read(json)!).Where(issue => issue.Severity == "error").Select(issue => issue.Path).ToArray();

    [Fact]
    public void A_baseline_test_with_a_heart_rate_limited_interval_is_valid()
    {
        Assert.Empty(Errors(BaselineTest()));
        Assert.Equal(0.9, WorkoutJson.Read(BaselineTest())!.Sequence![28].HeartRateLimit!.Maximum);
    }

    [Theory]
    [InlineData("tooHigh", "sequence[28].heartRateLimit.maximum")]
    [InlineData("ergOff", "sequence[28].heartRateLimit")]
    [InlineData("noHeartRateInterval", "coreGrindFtpTest")]
    [InlineData("unlimited", "coreGrindFtpTest")]
    [InlineData("scoredHeartRateInterval", "coreGrindFtpTest")]
    [InlineData("powerProfileEndRamp", "coreGrindFtpTest")]
    [InlineData("missingEffort", "coreGrindFtpTest")]
    public void Assessment_markers_and_heart_rate_limits_are_checked(string change, string path)
    {
        var json = BaselineTest(document =>
        {
            var marker = document["coreGrindFtpTest"]!.AsObject();
            var limited = document["sequence"]![28]!.AsObject();
            switch (change)
            {
                case "tooHigh": limited["heartRateLimit"]!["maximum"] = 1.2; break;
                case "ergOff": limited["ergMode"] = "off"; break;
                case "noHeartRateInterval": marker.Remove("heartRateIntervalId"); break;
                case "unlimited": limited.Remove("heartRateLimit"); break;
                case "scoredHeartRateInterval": marker["heartRateIntervalId"] = marker["scoredIntervalIds"]![0]!.GetValue<string>(); break;
                case "powerProfileEndRamp":
                case "missingEffort":
                    marker["protocolId"] = "power-profile";
                    marker.Remove("heartRateIntervalId");
                    marker.Remove("endRampOnPedalStop");
                    if (change == "powerProfileEndRamp") marker["endRampOnPedalStop"] = true;
                    else marker["scoredIntervalIds"] = new System.Text.Json.Nodes.JsonArray("00000000-0000-4000-8000-000000000099");
                    break;
            }
        });

        Assert.Contains(path, Errors(json));
    }

    [Fact]
    public void A_power_profile_scores_existing_efforts()
    {
        var json = BaselineTest(document =>
        {
            var marker = document["coreGrindFtpTest"]!.AsObject();
            marker["protocolId"] = "power-profile";
            marker.Remove("heartRateIntervalId");
            marker.Remove("endRampOnPedalStop");
            marker["scoredIntervalIds"] = new System.Text.Json.Nodes.JsonArray(
                "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002");
        });

        Assert.Empty(Errors(json));
    }

    [Fact]
    public void The_performed_plan_cuts_a_continuing_ramp_and_moves_the_rest_earlier()
    {
        var document = WorkoutJson.Read(BaselineTest())!;
        var plan = WorkoutCompiler.Compile(document);
        var test = document.CoreGrindFtpTest!;

        // 28 ramp steps of 60 s end at 1680; the ride's ramp ended at 130 s, inside the third step.
        var performed = WorkoutCompiler.Performed(plan, test, 130);

        Assert.Equal(plan.DurationSeconds - (1680 - 130), performed.DurationSeconds);
        Assert.Equal(4, performed.Occurrences.Count);
        Assert.Equal(10, performed.Occurrences[2].Interval.DurationSeconds);
        Assert.Equal(130, performed.Occurrences[3].OffsetSeconds);
        Assert.Same(plan, WorkoutCompiler.Performed(plan, test, 1680));
        Assert.Same(plan, WorkoutCompiler.Performed(plan, test with { ProtocolId = "ftp-ramp", HeartRateIntervalId = null }, 130));
    }
}

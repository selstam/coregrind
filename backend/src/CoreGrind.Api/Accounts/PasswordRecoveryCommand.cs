using System.Text;

namespace CoreGrind.Api.Accounts;

public static class PasswordRecoveryCommand
{
    public static async Task<int> RunAsync(IServiceProvider services)
    {
        if (Console.IsInputRedirected || Console.IsOutputRedirected)
        {
            Console.Error.WriteLine("Password recovery requires an interactive terminal. Do not pipe passwords or pass them as arguments.");
            return 2;
        }
        if (!services.GetRequiredService<AccountAvailability>().Configured)
        {
            Console.Error.WriteLine("Configure ConnectionStrings:Postgres before account recovery.");
            return 2;
        }
        Console.WriteLine("Local account recovery. This replaces the password and ends all browser sessions.");
        Console.Write("Account email: ");
        var email = Console.ReadLine();
        Console.Write("New password (12–128 characters; Escape cancels): ");
        var password = ReadPassword();
        if (password is null) return 2;
        Console.Write("Confirm new password: ");
        var confirmation = ReadPassword();
        if (confirmation is null) return 2;
        try
        {
            await using var scope = services.CreateAsyncScope();
            var result = await scope.ServiceProvider.GetRequiredService<PasswordRecovery>().ResetAsync(email, password, confirmation);
            Console.WriteLine(result.Succeeded ? "Password reset. All browser sessions are revoked. Sign in with the new password."
                : result.Errors.First().Description);
            return result.Succeeded ? 0 : 1;
        }
        catch (Exception)
        {
            // Never print database exceptions, tokens or passwords in the recovery console.
            Console.Error.WriteLine("Recovery failed. Check database availability and configuration before retrying.");
            return 1;
        }
    }

    private static string? ReadPassword()
    {
        var value = new StringBuilder();
        while (true)
        {
            var key = Console.ReadKey(intercept: true);
            if (key.Key == ConsoleKey.Escape) { Console.WriteLine("\nCancelled."); return null; }
            if (key.Key == ConsoleKey.Enter) { Console.WriteLine(); return value.ToString(); }
            if (key.Key == ConsoleKey.Backspace && value.Length > 0)
            {
                value.Length--;
                Console.Write("\b \b");
            }
            else if (!char.IsControl(key.KeyChar) && value.Length < 129)
            {
                value.Append(key.KeyChar);
                Console.Write('*');
            }
        }
    }
}

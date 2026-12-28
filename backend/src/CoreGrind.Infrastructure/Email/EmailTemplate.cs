namespace CoreGrind.Infrastructure.Email;

public sealed class EmailTemplate
{
    public string Key { get; set; } = "";
    public string Locale { get; set; } = "";
    public string Subject { get; set; } = "";
    public string HtmlBody { get; set; } = "";
    public string TextBody { get; set; } = "";
}

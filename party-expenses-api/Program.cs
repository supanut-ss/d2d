using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using PartyExpenses.Api;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<Db>();
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownNetworks.Clear();
    o.KnownProxies.Clear();
});
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    string Ip(HttpContext ctx) => ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown";
    o.AddPolicy("api", ctx => RateLimitPartition.GetFixedWindowLimiter(Ip(ctx),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 240, Window = TimeSpan.FromMinutes(1) }));
    // creating a party: a few an hour is normal
    o.AddPolicy("share", ctx => RateLimitPartition.GetFixedWindowLimiter(Ip(ctx),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromHours(1) }));
    // deleting a party asks for its PIN: slow down guessing from one address
    o.AddPolicy("pin", ctx => RateLimitPartition.GetFixedWindowLimiter(Ip(ctx),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromHours(1) }));
});

var app = builder.Build();
app.UseForwardedHeaders();
app.UseRateLimiter();
// /party-expenses -> /party-expenses/ so the page's relative URLs resolve under the app path.
app.Use(async (ctx, next) =>
{
    if (!ctx.Request.Path.HasValue && HttpMethods.IsGet(ctx.Request.Method))
    {
        ctx.Response.Redirect(ctx.Request.PathBase + "/" + ctx.Request.QueryString);
        return;
    }
    await next();
});
// wwwroot holds the built page (copied by the deploy script); always revalidate so a deploy shows up at once
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions { OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-cache" });
PartyExpenses.Api.PartyExpenses.Map(app);
app.MapGet("/status", () => Results.Json(new { ok = true, service = "party-expenses" }));
app.Run();

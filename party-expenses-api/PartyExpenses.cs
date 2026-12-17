using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PartyExpenses.Api;

public static class PartyExpenses
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly string[] DefaultCategories = ["food", "drink"];
    private static readonly Regex PinFormat = new(@"^\d{6}$");
    private static readonly Regex CategoryId = new(@"^[a-z0-9]{1,12}$");
    // wrong PIN attempts per party: five misses lock it for fifteen minutes (a PIN is only 6 digits)
    private static readonly ConcurrentDictionary<string, (int Fails, DateTime Until)> Attempts = new();
    private const string PinHeader = "X-Party-Pin";

    public static void Map(WebApplication app)
    {
        var routes = app.MapGroup("/").RequireRateLimiting("api");
        // GET / is the page itself: a POST-only route here would answer 405 before UseDefaultFiles gets a chance
        routes.MapGet("/", (IWebHostEnvironment env, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-cache";
            var page = Path.Combine(env.WebRootPath ?? "", "index.html");
            return File.Exists(page) ? Results.File(page, "text/html; charset=utf-8") : Results.NotFound();
        });
        routes.MapPost("/", Create).RequireRateLimiting("share");
        routes.MapGet("/list", List);
        routes.MapGet("/{id:guid}", Read);
        routes.MapDelete("/{id:guid}", Delete).RequireRateLimiting("pin");
        routes.MapPut("/{id:guid}", Update);
    }

    private static IResult Create(Party party, Db db, HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        var pin = context.Request.Headers[PinHeader].ToString();
        if (!Valid(party) || !Text(party!.Creator, 40) || !PinFormat.IsMatch(pin)) return Results.BadRequest();
        var id = Guid.NewGuid().ToString("N");
        using var connection = db.Open();
        Db.Exec(connection, "INSERT INTO party_expenses (id, revision, json, pin_hash) VALUES ($id, 0, $json, $pin)",
            ("$id", id), ("$json", JsonSerializer.Serialize(party, Json)), ("$pin", HashPin(pin)));
        return Results.Json(new { id, revision = 0, party }, statusCode: 201);
    }

    private static IResult Read(Guid id, Db db, HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        using var connection = db.Open();
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT revision, json FROM party_expenses WHERE id = $id";
        command.Parameters.AddWithValue("$id", id.ToString("N"));
        using var reader = command.ExecuteReader();
        return reader.Read()
            ? Results.Json(new Snapshot(reader.GetInt64(0), JsonSerializer.Deserialize<Party>(reader.GetString(1), Json)!))
            : Results.NotFound();
    }

    private static IResult List(Db db, HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        using var connection = db.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            SELECT id, json_extract(json, '$.name'), json_extract(json, '$.date'), json_extract(json, '$.creator'),
                   (SELECT COALESCE(SUM(json_extract(e.value, '$.cents')), 0) FROM json_each(party_expenses.json, '$.expenses') e)
            FROM party_expenses ORDER BY json_extract(json, '$.date') DESC, rowid DESC LIMIT 200
            """;
        using var reader = command.ExecuteReader();
        var items = new List<object>();
        while (reader.Read())
            items.Add(new { id = reader.GetString(0), name = reader.GetString(1), date = reader.GetString(2),
                creator = reader.IsDBNull(3) ? null : reader.GetString(3), cents = reader.GetInt64(4) });
        return Results.Json(items);
    }

    private static IResult Delete(Guid id, Db db, HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        using var connection = db.Open();
        var denied = CheckPin(connection, id, context, out var found);
        if (!found) return Results.NotFound();
        if (denied is not null) return denied;
        Db.Exec(connection, "DELETE FROM party_expenses WHERE id = $id", ("$id", id.ToString("N")));
        Attempts.TryRemove(id.ToString("N"), out _);
        return Results.NoContent();
    }

    private static IResult Update(Guid id, Snapshot snapshot, Db db, HttpContext context)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (snapshot.Revision < 0 || !Valid(snapshot.Party)) return Results.BadRequest();
        var party = snapshot.Party;
        using var connection = db.Open();
        using var existing = connection.CreateCommand();
        existing.CommandText = "SELECT json FROM party_expenses WHERE id = $id";
        existing.Parameters.AddWithValue("$id", id.ToString("N"));
        var stored = existing.ExecuteScalar() as string;
        if (stored is null) return Results.NotFound();
        var before = JsonSerializer.Deserialize<Party>(stored, Json)!;
        // the party's name, date and creator are the things a PIN protects; everything else is shared editing
        if (party.Name != before.Name || party.Date != before.Date || party.Creator != before.Creator ||
            PotKey(party, before.People.SequenceEqual(party.People)) != PotKey(before, before.People.SequenceEqual(party.People)))
        {
            if (party.Creator is not null && !Text(party.Creator, 40)) return Results.BadRequest();
            if (party.Creator is null && before.Creator is not null) return Results.BadRequest();
            var denied = CheckPin(connection, id, context, out _);
            if (denied is not null) return denied;
        }
        using var command = connection.CreateCommand();
        command.CommandText = "UPDATE party_expenses SET revision = revision + 1, json = $json WHERE id = $id AND revision = $revision";
        command.Parameters.AddWithValue("$id", id.ToString("N"));
        command.Parameters.AddWithValue("$revision", snapshot.Revision);
        command.Parameters.AddWithValue("$json", JsonSerializer.Serialize(party, Json));
        return command.ExecuteNonQuery() == 1
            ? Results.Json(new Snapshot(snapshot.Revision + 1, party))
            : Results.Conflict();
    }

    /// <summary>Null when the request may go ahead. A party saved before PINs existed has none and stays open.</summary>
    private static IResult? CheckPin(Microsoft.Data.Sqlite.SqliteConnection connection, Guid id, HttpContext context, out bool found)
    {
        using var command = connection.CreateCommand();
        command.CommandText = "SELECT pin_hash FROM party_expenses WHERE id = $id";
        command.Parameters.AddWithValue("$id", id.ToString("N"));
        using var reader = command.ExecuteReader();
        found = reader.Read();
        if (!found || reader.IsDBNull(0)) return null;
        var key = id.ToString("N");
        if (Attempts.TryGetValue(key, out var state) && state.Until > DateTime.UtcNow)
            return Results.Json(new { error = "locked" }, statusCode: StatusCodes.Status429TooManyRequests);
        var pin = context.Request.Headers[PinHeader].ToString();
        if (PinFormat.IsMatch(pin) && VerifyPin(pin, reader.GetString(0)))
        {
            Attempts.TryRemove(key, out _);
            return null;
        }
        var fails = (Attempts.TryGetValue(key, out state) && state.Until == default ? state.Fails : 0) + 1;
        Attempts[key] = fails >= 5 ? (0, DateTime.UtcNow.AddMinutes(15)) : (fails, default);
        return Results.Json(new { error = "pin" }, statusCode: StatusCodes.Status403Forbidden);
    }

    private static string HashPin(string pin)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(pin, salt, 100_000, HashAlgorithmName.SHA256, 32);
        return $"v1:{Convert.ToBase64String(salt)}:{Convert.ToBase64String(hash)}";
    }

    private static bool VerifyPin(string pin, string stored)
    {
        var parts = stored.Split(':');
        if (parts is not ["v1", var salt, var hash]) return false;
        var actual = Rfc2898DeriveBytes.Pbkdf2(pin, Convert.FromBase64String(salt), 100_000, HashAlgorithmName.SHA256, 32);
        return CryptographicOperations.FixedTimeEquals(actual, Convert.FromBase64String(hash));
    }

    /// <summary>
    /// The pot as comparable text: what each person put in, plus the amount spread over each category. Parties saved with the
    /// older per-person pool count as the sums of it. When names changed (a rename) names are left out, so renaming is not a pot edit.
    /// </summary>
    private static string PotKey(Party party, bool withNames)
    {
        var contrib = party.Contrib ?? (party.Pool ?? []).ToDictionary(person => person.Key, person => person.Value.Values.Sum());
        var spread = party.Pot ?? (party.Contrib is null ? (party.Pool ?? [])
            .SelectMany(person => person.Value).GroupBy(entry => entry.Key).ToDictionary(group => group.Key, group => group.Sum(entry => entry.Value)) : []);
        return string.Join(";", contrib.Where(entry => entry.Value > 0).Select(entry => $"c|{(withNames ? entry.Key : "")}|{entry.Value}")
            .Concat(spread.Where(entry => entry.Value > 0).Select(entry => $"p|{entry.Key}|{entry.Value}")).Order(StringComparer.Ordinal));
    }

    private static bool Valid(Party? party)
    {
        if (party is null || !Text(party.Name, 80) || party.Date == default ||
            party.People is not { Length: >= 1 and <= 50 } || !party.People.All(name => Text(name, 60)) ||
            party.Expenses is not { Length: <= 250 }) return false;
        var people = party.People.ToHashSet(StringComparer.Ordinal);
        // categories: the party's own list (1-10), or the two defaults when none was ever set
        HashSet<string> ids;
        if (party.Categories is null) ids = [.. DefaultCategories];
        else
        {
            if (party.Categories is not { Length: >= 1 and <= 10 } list ||
                !list.All(category => category is not null && CategoryId.IsMatch(category.Id ?? "") && Text(category.Name, 30)) ||
                list.Select(category => category.Id).Distinct().Count() != list.Length ||
                list.Select(category => category.Name).Distinct(StringComparer.OrdinalIgnoreCase).Count() != list.Length) return false;
            ids = list.Select(category => category.Id).ToHashSet();
        }
        // heads: how many people a name stands for in each category (a guest who brought a partner counts 2)
        if (party.Heads is { } heads && (heads.Count > 50 || !heads.All(entry => people.Contains(entry.Key) && entry.Value is { } categories &&
            categories.All(category => ids.Contains(category.Key) && category.Value is >= 1 and <= 20)))) return false;
        // fixed: an amount (in cents) set by hand for a person in a category, for someone who came late or left early
        if (party.Fixed is { } fixedAmounts && (fixedAmounts.Count > 50 || !fixedAmounts.All(entry => people.Contains(entry.Key) && entry.Value is { } categories &&
            categories.All(category => ids.Contains(category.Key) && category.Value is >= 0 and <= 100000000)))) return false;
        // pot: one amount per category for the whole party; it pays bills before the rest is split
        if (party.Pot is { } pot && (pot.Count > 20 || !pot.All(entry => ids.Contains(entry.Key) && entry.Value is >= 0 and <= 100000000))) return false;
        // contrib: what each person put into the shared pot (cents)
        if (party.Contrib is { } contrib && (contrib.Count > 50 || !contrib.All(entry => people.Contains(entry.Key) && entry.Value is >= 0 and <= 100000000))) return false;
        // pool (older): money each person put into the shared pot, per category; it pays bills before the rest is split
        if (party.Pool is { } pool && (pool.Count > 50 || !pool.All(entry => people.Contains(entry.Key) && entry.Value is { } categories &&
            categories.All(category => ids.Contains(category.Key) && category.Value is >= 0 and <= 100000000)))) return false;
        return people.Count == party.People.Length && party.Expenses.All(expense =>
            expense is not null && Guid.TryParse(expense.Id, out _) && Text(expense.Title, 120) &&
            ids.Contains(expense.Category) && expense.Cents is >= 1 and <= 100000000 &&
            people.Contains(expense.Payer) && expense.Members is { Length: >= 1 and <= 50 } &&
            expense.Members.All(people.Contains) && expense.Members.Distinct().Count() == expense.Members.Length)
            && party.Expenses.Select(expense => expense.Id).Distinct().Count() == party.Expenses.Length;
    }

    private static bool Text(string? value, int max) =>
        !string.IsNullOrWhiteSpace(value) && value.Length <= max && value == value.Trim();

    public sealed record Snapshot(long Revision, Party Party);
    public sealed record Category(string Id, string Name);
    public sealed record Party(string Name, DateOnly Date, string[] People, Expense[] Expenses, string? Creator = null,
        Dictionary<string, Dictionary<string, int>>? Heads = null, Dictionary<string, Dictionary<string, int>>? Fixed = null,
        Category[]? Categories = null, Dictionary<string, Dictionary<string, int>>? Pool = null, Dictionary<string, int>? Pot = null, Dictionary<string, int>? Contrib = null);
    public sealed record Expense(string Id, string Title, string Category, int Cents, string Payer, string[] Members);
}

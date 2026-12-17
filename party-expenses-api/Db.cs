using Microsoft.Data.Sqlite;

namespace PartyExpenses.Api;

/// <summary>The SQLite database (party.db) in App_Data, or in PartyExpenses:DataDir when set.</summary>
public sealed class Db
{
    private readonly string _connectionString;

    public Db(IWebHostEnvironment env, IConfiguration config)
    {
        var configured = config["PartyExpenses:DataDir"];
        var root = string.IsNullOrWhiteSpace(configured)
            ? Path.Combine(env.ContentRootPath, "App_Data")
            : Path.GetFullPath(configured, env.ContentRootPath);
        Directory.CreateDirectory(root);
        _connectionString = new SqliteConnectionStringBuilder { DataSource = Path.Combine(root, "party.db"), DefaultTimeout = 30 }.ToString();
        using var c = Open();
        Exec(c, """
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS party_expenses(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, json TEXT NOT NULL);
            """);
        // PIN column came after the first release: add it to databases created without it
        using var info = c.CreateCommand();
        info.CommandText = "SELECT COUNT(*) FROM pragma_table_info('party_expenses') WHERE name = 'pin_hash'";
        if ((long)info.ExecuteScalar()! == 0) Exec(c, "ALTER TABLE party_expenses ADD COLUMN pin_hash TEXT");
    }

    public SqliteConnection Open()
    {
        var c = new SqliteConnection(_connectionString);
        c.Open();
        return c;
    }

    public static void Exec(SqliteConnection c, string sql, params (string Name, object? Value)[] args)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value ?? DBNull.Value);
        cmd.ExecuteNonQuery();
    }
}

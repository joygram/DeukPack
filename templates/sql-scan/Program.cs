using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using System.Text.Json;

// Compile syntax only. Never load or execute project code during discovery.
var trees = new List<SyntaxTree>();
foreach (string file in JsonSerializer.Deserialize<string[]>(Console.In.ReadToEnd())!)
{
    var source = File.ReadAllText(file);
    if (source.Contains("DpQuery"))
        trees.Add(CSharpSyntaxTree.ParseText(source, path: file));
}
var compilation = CSharpCompilation.Create("Queries", trees,
    new[] { MetadataReference.CreateFromFile(typeof(object).Assembly.Location) });
var queries = new List<object>();
#if postgres || mssql
using var server = new ServerAnalyzer(Environment.GetEnvironmentVariable("DPSQL_CONNECTION")
    ?? throw new Exception("Set DPSQL_CONNECTION for metadata analysis"));
#endif
foreach (var tree in trees)
{
    var model = compilation.GetSemanticModel(tree);
    foreach (var tag in tree.GetRoot().DescendantNodes().OfType<AttributeSyntax>())
    {
        if (tag.Name.ToString().Split('.').Last() is not ("DpQuery" or "DpQueryAttribute")) continue;
        var at = tag.GetLocation().GetLineSpan();
        string location = $"{tree.FilePath}:{at.StartLinePosition.Line + 1}";
        if (tag.Parent?.Parent is not PropertyDeclarationSyntax property ||
            !property.Modifiers.Any(SyntaxKind.StaticKeyword) ||
            model.GetDeclaredSymbol(property)?.Type.SpecialType != SpecialType.System_String)
            throw new Exception($"{location}: DpQuery requires a static string property");
        var expression = property.ExpressionBody?.Expression;
        if (property.AccessorList is { Accessors.Count: 1 } accessors &&
            accessors.Accessors[0].IsKind(SyntaxKind.GetAccessorDeclaration))
            expression = property.Initializer?.Value ?? accessors.Accessors[0].ExpressionBody?.Expression;
        if (expression == null || model.GetConstantValue(expression).Value is not string sql)
            throw new Exception($"{location}: use a constant SQL expression or a getter-only initializer");
        string mode = "many";
        if (tag.ArgumentList is { Arguments.Count: > 0 } list)
        {
            bool selected = true;
            var assigned = new HashSet<string>();
            for (int i = 0; i < list.Arguments.Count; i++)
            {
                var arg = list.Arguments[i];
                string key = arg.NameColon?.Name.Identifier.ValueText ?? (i == 0 ? "mode" : "target");
                if (i >= 2 || arg.NameEquals != null || key is not ("mode" or "target") || !assigned.Add(key))
                    throw new Exception($"{location}: invalid DpQuery argument {key}");
                var constant = model.GetConstantValue(arg.Expression);
                if (!constant.HasValue) throw new Exception($"{location}: expected constant {key}");
                if (key == "mode")
                    mode = constant.Value as string ?? throw new Exception($"{location}: expected string mode");
                else if (constant.Value != null)
                {
                    var dbTarget = constant.Value as string;
                    if (dbTarget is not ("sqlite" or "mysql" or "postgres" or "mssql"))
                        throw new Exception($"{location}: unknown DpQuery database");
                    if (dbTarget != args[0]) selected = false;
                }
            }
            if (!selected) continue;
        }
        object? columns = null;
#if postgres || mssql
        try { columns = server.Describe(sql); }
        catch (Exception e) { throw new Exception($"{location}: {e.Message}"); }
#endif
        queries.Add(new { name = property.Identifier.ValueText, mode, sql, location, columns });
    }
}
Console.Write(JsonSerializer.Serialize(queries));

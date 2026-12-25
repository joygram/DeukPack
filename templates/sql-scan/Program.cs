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
            if (list.Arguments.Count > 2 || model.GetConstantValue(list.Arguments[0].Expression).Value is not string m)
                throw new Exception($"{location}: expected DpQuery(\"one\"), DpQuery(\"many\") or DpQuery(\"stream\")");
            mode = m;
            if (list.Arguments.Count == 2)
            {
                var target = model.GetConstantValue(list.Arguments[1].Expression).Value as string;
                if (target is not ("sqlite" or "mysql" or "postgres" or "mssql"))
                    throw new Exception($"{location}: unknown DpQuery database");
                if (target != args[0]) continue;
            }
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

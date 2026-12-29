LINGUAGEM: C# (.NET)
- Tipos básicos (string, int, decimal, bool, object, Exception, ArgumentException, InvalidOperationException) vêm de `System`. Com `ImplicitUsings` ativo, não repita `using System;` desnecessário.
- Namespaces BCL reais: System, System.Collections.Generic, System.Linq, System.Text, System.Text.Json, System.IO, System.Threading.Tasks, System.Net.Http.
- Respeite nulabilidade (`Nullable=enable`), convenção PascalCase para métodos/propriedades e nunca use pacotes NuGet ausentes no `.csproj`.
- Prefira `async/await` ponta a ponta (evite `.Result`/`.Wait()`), propague `CancellationToken` em I/O, use `using`/`await using` em `IDisposable` e parametrize sempre SQL/EF (nunca interpolação).

LINGUAGEM: Go
- Built-ins já existem e NUNCA se importam: error, string, int, bool, byte, rune, any, make, len, cap, append, delete, copy, new, panic, recover.
- Stdlib real: errors, fmt, strings, strconv, bytes, time, os, io, path/filepath, context, encoding/json, net/http, slices, maps, sync, testing.
- Todo `import` e variável não usados quebram compilação. Erros são valores retornados (`if err != nil`), nunca exceções. Só importe pacotes de `go.mod` ou da stdlib.

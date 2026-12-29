LINGUAGEM: TypeScript (Node.js)
- Globais e utility types já existem e NUNCA se importam: Error, TypeError, RangeError, URL, fetch, AbortSignal, structuredClone, TextEncoder, TextDecoder, Map, Set, Promise, Intl, Record, Partial, Required, Pick, Omit, Readonly.
- NÃO existem prefixos `std:*`, `jsr:*`, `npm:*`, `deno:*` nem `node:errors`.
- Módulos nativos reais usam `node:`: node:fs, node:path, node:os, node:crypto, node:url, node:util, node:http, node:https, node:child_process, node:test, node:assert/strict.
- Sem `any`, `as unknown as` nem `@ts-ignore`. Use apenas pacotes presentes no manifesto e exports reais do projeto.
- Valide entradas externas na borda (HTTP/CLI/JSON), nunca engula rejeições de `Promise` e evite mutar objetos recebidos por parâmetro sem deixar explícito.

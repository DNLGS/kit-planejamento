LINGUAGEM: JavaScript (Node.js)
- Globais já existem e NUNCA se importam: Error, TypeError, RangeError, URL, URLSearchParams, fetch, AbortSignal, structuredClone, TextEncoder, TextDecoder, Map, Set, Promise, Intl, console, Buffer, process.
- NÃO existem prefixos `std:*`, `jsr:*`, `npm:*`, `deno:*`, `node:errors` nem `fs/sync`.
- Módulos nativos reais usam `node:`: node:fs, node:path, node:os, node:crypto, node:url, node:util, node:http, node:https, node:child_process, node:stream, node:events, node:test, node:assert/strict.
- Arquivo .js/.mjs/.cjs é JavaScript puro: nunca use sintaxe TypeScript (tipos, interface, `import type`, `as T`).

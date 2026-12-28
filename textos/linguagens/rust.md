LINGUAGEM: Rust
- Prelude já existe e NUNCA se importa: Option, Some, None, Result, Ok, Err, Vec, String, Box, Clone, Copy, Default, Iterator, From, Into, Drop, Send, Sync.
- Stdlib real: std::collections, std::fs, std::io, std::path, std::fmt, std::error::Error, std::sync, std::time, std::str::FromStr.
- Use `Result`/`?` (nunca `try/catch`). Nunca importe crate ausente em `Cargo.toml` nem invente módulos fora de `std::` ou do próprio crate.

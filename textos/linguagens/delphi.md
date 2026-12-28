LINGUAGEM: Delphi / Object Pascal (FPC/Lazarus)
- Intrínsecos já existem sem `uses` inventado: string, Integer, Int64, Double, Currency, Boolean, TObject, Exception, Length, Copy, Pos, Assigned, FreeAndNil, Inc, Dec.
- Units RTL reais: System.SysUtils (ou SysUtils), System.Classes (ou Classes), System.Generics.Collections, System.StrUtils, System.DateUtils, System.Math, System.IOUtils.
- Proteja objetos criados localmente com `try..finally Free; end;`. Não invente units nem métodos de C#/JS; preserve acentuação/Windows-1252.

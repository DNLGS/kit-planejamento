MODELO COMPLETO — em `<docsDir>/`. Faça só os documentos que o pedido citar.

SPEC.md (o quê; sem tecnologia)
```
# SPEC — <nome>
PROBLEMA · USUARIOS · OBJETIVO (medível) · FORA
## Funcionalidades
- F-01: <nome> — <1 linha>
### CA-01: <título> (F-01)
Dado <estado> · Quando <ação> · Então <resultado observável>
## Regras de negócio
## Dados (sensíveis marcados)
## Em aberto
- <pergunta> — dono — até quando
```

CONSTITUTION.md (regras que toda task segue; 1 linha cada, até 25)
```
- AR-01: <arquitetura>   - SE-01: <segurança>   - QC-01: <qualidade>
```

DESIGN.md (como)
```
# DESIGN — <nome>
ARQUITETURA: <escolha> · descartado: <opção>, <motivo>
MODULOS: <nome — responsabilidade — depende de>
CONTRATOS: <rotas, eventos, tipos reais>
DADOS: <tabelas, chaves, migração e volta>
ERROS · SEGURANCA · OBSERVABILIDADE: <só o que foge do padrão>
```

PLAN.md (ordem): S-1, S-2... cada um entrega algo que funciona. Objetivo, tasks, risco.

tasks/S-1.md, tasks/S-2.md: `## S-1 <nome>` + tasks no formato exato, citando CA-xx e regras. Detalhe só a sprint atual; as outras, só título no PLAN.

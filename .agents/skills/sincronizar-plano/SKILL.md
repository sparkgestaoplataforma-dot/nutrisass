---
name: sincronizar-plano
description: >-
  Use this skill when checking whether the NutriSaaS master plan
  (plan/ordem-de-guerra-nutrisaas.md) and the backlog (plan/backlog-fases-1-a-4.md)
  are out of date against the agent rules (AGENTS.md, .agents/rules), merged pull
  requests, the Prisma schema/code, and the DockNotes board, before planning the
  next steps, creating cards, or starting a new phase.
---

# Skill: Sincronizar o Plano com a Realidade (`sincronizar-plano`)

O plano (`plan/ordem-de-guerra-nutrisaas.md`) e o backlog (`plan/backlog-fases-1-a-4.md`) envelhecem a cada PR mergeado, regra nova ou card criado. Esta skill **audita** essa distância e entrega um relatório acionável. Ela **não** reescreve o plano por conta própria.

## Quando usar
- Antes de especificar ou criar cards de uma fase (`especificar-task`).
- Antes de iniciar uma fase nova ou depois de uma leva de PRs mergeados.
- Quando o usuário desconfiar que o plano está desatualizado.

## Passo 1 — Atualizar as referências
```bash
git fetch -q origin
git log --oneline HEAD..origin/develop          # a develop local está atrás?
git status --short plan/ CONTEXTO_*.md           # edições do plano sem commit?
```
Anote a data de **"Última sincronização"** que o plano declara no topo. Ela é o ponto de corte dos passos seguintes.

## Passo 2 — O que mudou desde a última sincronização
```bash
gh pr list --state merged --base develop --search "merged:>=<AAAA-MM-DD>" --json number,title,headRefName,mergedAt
gh pr list --state open --json number,title,headRefName
git log --since=<AAAA-MM-DD> --format='%h %ad %s' --date=short origin/develop -- AGENTS.md .agents/rules apps/api/prisma/schema.prisma packages/shared/src
git diff <commit-da-ultima-sincronizacao> origin/develop -- AGENTS.md .agents/rules
```
Leia os diffs das regras: toda regra nova ou alterada é candidata a contradizer o plano.

## Passo 3 — Conferir cada afirmação do plano e do backlog
Percorra as seções de **status** (Fase 0, pré-requisitos, "em review", "pendente") e os **contratos** das tasks ainda não executadas:
1. **Status de PRs/cards**: cada PR citado como "em review" ou "pendente" ainda está nesse estado (`gh pr view <n> --json state`)?
2. **Regras de negócio**: perfis, matriz de permissões, cotas e fluxos descritos no plano batem com a regra 02, a regra 05 e o `AGENTS.md` atuais? Uma regra mergeada depois da última sincronização prevalece sobre o plano até o humano decidir.
3. **Nomes no código**: models, enums, helpers, rotas e arquivos citados nos contratos existem (ou ainda não existem, se a task é que os cria)? Use `git grep -n "<nome>" origin/develop -- apps packages`.
4. **Pré-requisitos e dependências**: alguma task depende de algo já entregue de outro jeito (ex.: um helper que outro PR criou com outro nome)?
5. **Arquivos de contexto soltos** (`CONTEXTO_*.md`, notas fora do git): contradizem o plano? Sugira arquivar/apagar, nunca apague sem ordem.

## Passo 4 — Conferir o board (MCP `docknotes`, ver skill `docknotes-board`)
- `get_board(projectId)`: cards citados no plano (`SAASN-XX`) mudaram de coluna? Existem cards **novos** (número maior que o maior citado) sem lugar no plano?
- Leia cards relevantes com `search_work_items` (o `get_work_item` volta vazio). Descrições de card podem trazer regras que o plano não tem (ex.: "trial 14 dias").
- **Somente leitura** nesta skill: não crie, mova nem comente cards sem pedido do usuário.

## Passo 5 — Relatório
Entregue ao usuário, agrupado por tipo, uma tabela:

| Tipo | Onde no plano | O plano diz | Realidade (fonte) | Ação sugerida |
| :--- | :--- | :--- | :--- | :--- |

Tipos:
- **Status desatualizado**: PR/card mudou de estado. Ação: atualizar o texto.
- **Contradição de regra**: regra nova diverge do plano. Ação: **decisão do usuário**; ofereça um interrogatório (skill `grilling`) quando houver mais de uma.
- **Nome/código divergente**: contrato cita algo que não existe ou mudou. Ação: corrigir o contrato da task.
- **Lacuna**: card, regra ou fluxo novo sem lugar no plano. Ação: decidir em que fase entra.
- **Contexto solto desatualizado**: arquivo fora do git que pode confundir agentes.

## Passo 6 — Atualizar (só com ordem do usuário)
1. Decisões de negócio vêm do usuário; não invente regra para fechar uma contradição.
2. Atualize plano e backlog numa branch `docs/<descricao>` saindo da `develop` atualizada, junto com a data de **"Última sincronização"** no topo dos dois arquivos.
3. Regras que descrevem o comportamento **atual** do código (regra 02, `AGENTS.md`) só mudam junto com o PR que muda o código; a regra 05 descreve o destino e pode mudar no PR de documentação.
4. Skills alteradas entram no mesmo commit em `.agents/skills/` e `.claude/skills/`.

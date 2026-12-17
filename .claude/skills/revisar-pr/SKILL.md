---
name: revisar-pr
description: >-
  Use this skill to adversarially review a NutriSaaS branch or Pull Request for
  business-logic and security bugs before it reaches human code review: checks every
  promise of the card/PR against the code, attacks the change with the project's
  attack checklist (roteiro.md) and only reports a blocker when a failing test proves it.
  In Claude Code, always run it through the `revisor` subagent (separate context),
  never in the same context that wrote the code.
---

# Skill: Revisão Adversarial de Branch/PR (`revisar-pr`)

O objetivo **não** é "revisar o PR". É **achar como quebrar o PR**: um cenário concreto em que o código faz algo diferente do que o card, as regras ou a descrição prometem.

Quem escreveu o código lê o código como "deveria funcionar". Por isso esta revisão roda **em contexto separado** (no Claude Code, o subagente `revisor`; no Antigravity, uma sessão nova) e **não recebe a explicação do autor**. Toda afirmação do autor ("o service já trava isso", "coberto por teste") é uma **promessa a conferir**, não um fato.

## Entrada (só isto)
- Número do PR (fluxo padrão: o PR já foi aberto) — ou branch e base, para revisão local antes do PR.
- Número do card `SAASN-XX`.

Não use resumo, plano ou justificativa do autor como fonte. Se o chamador mandar, ignore.

## Fontes de verdade
1. O card no DockNotes (`docknotes-board`, Fluxo 2: `get_board` → `search_work_items`): critérios de aceite, escopo, plano de testes.
2. `AGENTS.md`, `.agents/rules/02-regras-negocio-seguranca.md`, `.agents/rules/05-saas-planos-e-backoffice.md` (e a 03 para onde os testes ficam).
3. O código da branch, **inteiro** — não só o diff. Bug de lógica costuma estar no caminho que o diff **não** tocou.
4. `roteiro.md` (nesta pasta): o roteiro de ataque.

## Procedimento

### 1. Mapear o diff
```bash
git fetch -q origin
git diff --stat origin/develop...HEAD
git diff origin/develop...HEAD -- apps/ packages/
```
Liste: rotas novas/alteradas (método, caminho, middlewares), métodos de service, models/migrations, telas e schemas Zod tocados.

### 2. Listar as promessas
Monte a lista do que foi prometido, com a fonte de cada item:
- critérios de aceite e plano de testes do card;
- descrição do PR (`gh pr view <n> --json body`), se houver;
- comentários e docstrings do diff que afirmem um comportamento ("com a clínica bloqueada, nenhum usuário entra");
- alterações em `.agents/rules`, plano ou skills feitas no mesmo PR.

Cada promessa vira um item a provar ou derrubar no passo 4.

### 3. Atacar com o roteiro
Comece pela tabela de **Hotspots** de `roteiro.md`: se o diff toca (ou depende de) algum deles, leia a função inteira, não só as linhas alteradas. Depois, para cada rota, service, tela e migration tocados, percorra **todas** as seções do roteiro que se aplicam. Antes de concluir que algo está protegido, ache a linha que protege. Use `grep` para achar **todos** os leitores e gravadores do dado tocado, não só os do diff.

### 4. Provar com teste que falha
Um achado só é **Bloqueador** com um teste que falha demonstrando o problema:
- Escreva o teste **num arquivo novo** com sufixo `.revisor.spec.ts`, ao lado do spec existente do módulo (ou em `apps/api/src/test/`), reaproveitando os mocks do spec vizinho (`prismaMock`, `supertest` no `app`).
- Rode só ele: `npx vitest run <caminho> --root apps/api` (ou `--root apps/web`).
- O teste deve falhar **pelo motivo do achado** (status, dado vazado, gravação indevida), não por erro de setup. Se falhar por setup, conserte o setup ou rebaixe para Suspeita.
- **Nunca edite** código de produção nem specs existentes. Você está numa worktree isolada; o código do teste é copiado no relatório como evidência, e o arquivo é **apagado no fim da revisão**, depois da publicação. No Claude Code, o subagente `revisor` também devolve a worktree ao estado em que nasceu, para o harness removê-la (seção **Limpeza** de `.claude/agents/revisor.md`).

Corrida (concorrência) raramente é reproduzível com mock: prove pela ordem das chamadas (ex.: a trava do `comTravaDaClinica` não foi chamada antes da leitura do modo; leitura feita fora do `tx`) com `expect(mock).toHaveBeenCalledBefore` ou inspecionando `mock.invocationCallOrder`.

Sem teste que falha → o achado vai para **Suspeitas**, com o motivo de não ter sido provado.

### 5. Tentar derrubar o próprio achado
Antes de reportar, procure o que o invalida: guard em outra camada (`authMiddleware`, `clinicalGuard`, `roleGuard`, `validate`), constraint do banco, Zod que já recusa, regra que permite o comportamento de propósito. Se derrubou, descarte.

## Relatório (formato fixo)

```markdown
## Revisão adversarial — SAASN-XX (<branch>)

### 🔴 Bloqueadores (com teste que falha)
**1. <frase do problema>** — `arquivo.ts:linha`
- Cenário: <quem faz o quê, com que dado, e o que acontece>
- Fere: <critério do card / regra 02 §x / promessa da descrição>
- Teste (`<caminho>.revisor.spec.ts`), falha com: `<mensagem do vitest>`
  ```ts
  <código do teste>
  ```

### 🟡 Suspeitas (sem prova)
- `arquivo.ts:linha` — <cenário> — <por que não foi provado>

### ✅ Promessas conferidas
| Promessa | Fonte | Resultado | Onde |
| :-- | :-- | :-- | :-- |

### Fora do diff
<problemas pré-existentes vistos no caminho; não bloqueiam>
```

Sem achados: diga isso, e liste as promessas conferidas e as seções do roteiro aplicadas. Não invente achado para "ter algo".

## Publicação no PR
Com número de PR, publique o relatório como **comentário** (nunca aprovação nem pedido de mudança) com o script desta pasta:
```bash
bash comentar-pr.sh <numero-do-pr> relatorio.md
```
- O script usa a conta do revisor (`REVISOR_GH_USER`, padrão `sparkgestaoplataforma-dot`) se ela estiver logada no `gh`; senão, a conta ativa. O comentário sempre abre com o cabeçalho **🤖 Agente Revisor** e o commit revisado.
- Só a primeira rodada, logo após abrir o PR, é automática. Rodadas seguintes só com aval explícito do usuário; cada uma gera um comentário novo (não edite os anteriores).
- No Antigravity, sem o script: `gh pr comment <n> --body-file relatorio.md` com o mesmo cabeçalho no topo.

## Manutenção do roteiro
Todo bug que escapar desta revisão e for pego por humano, CI ou produção vira um item novo em `roteiro.md` (com o caso real) **e** um teste fixo no repositório. Altere `.agents/skills/revisar-pr` e `.claude/skills/revisar-pr` no mesmo commit.

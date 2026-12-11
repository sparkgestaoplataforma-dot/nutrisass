---
name: executar-task
description: >-
  Use this skill when implementing a SAASN-XX issue from DockNotes end-to-end in
  NutriSaaS: reading the card drawer, verifying assignee ownership, moving status to
  Fazendo, creating the GitFlow branch from develop, executing TDD Red-Green-Refactor,
  running pre-pr-check, and generating the PR description.
---

# Skill: Executar Task Ponta a Ponta (`executar-task`)

Siga este fluxo padronizado sempre que o usuário pedir para implementar uma issue `SAASN-XX` do DockNotes.

## Passo 1 — Leitura no DockNotes e Trava de Responsável
1. Siga `.agents/skills/docknotes-board/SKILL.md` (**Fluxo 2**, via MCP `docknotes`):
   - Localize o card `SAASN-XX` com `get_board` (campo `number`) e leia-o com `search_work_items` pelo título (descrição, tipo, prioridade, `assignees`, checklists). `get_work_item` volta vazio no MCP atual.
   - Se precisar de `Comentários` ou `Sub-tasks` (o MCP não os retorna), peça ao usuário para colá-los no chat.
   - **Valide o Responsável**: Confirme que `Jeffson Luiz Oliveira de Lima Santos` está em `assignees`. Caso contrário, interrompa e avise o usuário.
   - **Mova para `Fazendo`**: `move_work_item(id, columnId: <coluna "Fazendo" do get_board>)` (com `columnName` o MCP dá 404).

## Passo 2 — Diagnóstico Rápido no Código (Se o Card Antigo Não Estiver "Mastigado")
- Se o card já tiver o contrato completo da skill `especificar-task`, siga-o diretamente.
- Se for um card legado/curto (ex.: apenas título ou resumo breve), inspecione os arquivos afetados no repositório e monte internamente o checklist de:
  - Contratos Zod (`@nutricao/shared`) e Prisma (`schema.prisma`)
  - Isolamento `clinicaId` + FKs do payload (`.agents/rules/02-regras-negocio-seguranca.md`)
  - Guards RBAC (`clinicalGuard` / `roleGuard`) e Cotas/Features (`05-saas-planos-e-backoffice.md`)
  - Cenários de teste unitário (TDD)

## Passo 3 — Preparar Branch GitFlow a partir da `develop`
1. Certifique-se de partir da branch `develop` limpa e atualizada.
2. Crie a branch no padrão de `.agents/rules/04-git-branches-ci.md`:
   - `feat/<modulo>-saasn-<numero>-<slug>`
   - `fix/<modulo>-saasn-<numero>-<slug>`
   - `refactor/<modulo>-saasn-<numero>-<slug>`

## Passo 4 — Desenvolvimento Guiado por Testes (TDD: Red → Green → Refactor)
1. Se envolver API/Backend, siga `.agents/skills/criar-modulo-api/SKILL.md`.
2. Se envolver cálculo clínico/antropométrico, siga `.agents/skills/criar-calculo-nutricional/SKILL.md`.
3. Se encontrar código legado fora de Clean Architecture no módulo tocado, aplique `.agents/skills/padronizar-modulo/SKILL.md` dentro do escopo seguro.
4. Escreva primeiro os testes falhando (**Red**), implemente a solução mínima limpa (**Green**) e refatore mantendo os testes verdes (**Refactor**).

## Passo 5 — Gate de Qualidade (`pre-pr-check`)
Execute obrigatoriamente `.agents/skills/pre-pr-check/SKILL.md`:
1. Auditorias `grep` de Clean Architecture e segurança.
2. `npm run lint` (`0` erros).
3. `npm test` (`0` falhas).
4. `npm run build` (`0` erros).

## Passo 6 — Entrega, Commit e Pull Request
1. Realize commit(s) seguindo Conventional Commits em português (ex.: `fix(agenda): valida clinicaId na edicao e exclusao de agendamentos`).
2. Quando o usuário solicitar push/abertura de PR, execute `.agents/skills/gerar-descricao-pr/SKILL.md` e abra o PR com base **`develop`** (ou a branch-base, se empilhado; nunca `main`).
3. **Lembrete DockNotes**: Mantenha o card em **`Fazendo`** — o movimento final para **`Concluído`** cabe exclusivamente ao humano após revisão.

## Passo 7 — Revisão Adversarial Automática no PR (`revisar-pr`)
Logo após abrir o PR (sem esperar novo pedido), rode **uma** rodada da revisão **em contexto separado**. Ela publica o relatório como comentário **🤖 Agente Revisor** no PR.
1. **Claude Code**: subagente `revisor`, com prompt contendo **apenas** o PR e o card (ex.: `Revise o PR #42. Card: SAASN-185.`). Não inclua resumo, plano, decisões nem explicações da implementação.
   **Antigravity / outros**: sessão nova, invocando `.agents/skills/revisar-pr/SKILL.md` com a mesma entrada.
2. **Analise cada achado antes de agir** — o revisor também erra (falso positivo, regra mal interpretada, correção sugerida pior que o problema). Para cada bloqueador e suspeita, confira no código e nas regras se o cenário é real e se a correção sugerida é a melhor:
   - **Faz sentido** → aplique (com a correção sugerida ou outra melhor).
   - **Não faz sentido** → não aplique e **comente no PR o porquê** (com a evidência: guard em outra camada, regra que permite, teste que mostra o contrário).
   - **Depende de decisão de negócio** → pergunte ao usuário antes.
3. **Bloqueadores aceitos**: traga o teste para o spec do módulo, corrija (Red → Green), rode o `pre-pr-check`, faça commit e push na mesma branch e responda no PR o que foi corrigido.
   - **Só a primeira rodada é automática.** Uma nova rodada do revisor (depois das correções ou a qualquer momento) só roda com o aval explícito do usuário; você pode sugerir, mas pergunte antes.
4. **Resposta no PR**: um comentário (conta ativa do autor) item a item: o que foi corrigido (commit) e o que não foi, com o motivo.
5. **Suspeitas**: mostre ao usuário com sua avaliação; não corrija sem ele decidir.
6. Se o usuário discordar de um bloqueador por regra de negócio intencional, registre a decisão na regra 02/plano e responda no PR; se o revisor errou por falta de contexto, ajuste `roteiro.md`.
7. O comentário do revisor **não** substitui a aprovação humana obrigatória (regra 04, seção 4).

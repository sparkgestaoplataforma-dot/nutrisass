---
name: docknotes-board
description: >-
  Use this skill whenever reading or writing the DockNotes board of the NutriSaaS
  project (SAASN) through the `docknotes` MCP server: finding a SAASN-XX card,
  reading its details and assignees, creating new cards in Backlog, updating
  descriptions, commenting, or moving a card to Fazendo.
---

# Skill: Operação do Board DockNotes via MCP (`docknotes-board`)

O DockNotes possui servidor MCP oficial (pacote npm [`docknotes-mcp`](https://www.npmjs.com/package/docknotes-mcp), mantido pelo Talles). Toda leitura e escrita no board é feita pelas ferramentas desse MCP — **não** use mais automação de navegador para o fluxo normal.

---

## 0. Setup (uma vez por máquina/desenvolvedor)

1. Gere seu token pessoal em **DockNotes → avatar → Meu Perfil → API Tokens → + Novo token** (aparece uma única vez; prefixo `dnt_live_`).
2. Registre o servidor no seu agente **fora do repositório**:
   - **Claude Code** (escopo de usuário ou local, gravado em `~/.claude.json`):
     ```bash
     claude mcp add docknotes --scope user -e DOCKNOTES_TOKEN=<seu_token> -- npx -y docknotes-mcp@0.1.0
     ```
   - **Antigravity / Claude Desktop / outros**: adicione no arquivo de configuração de MCP do cliente:
     ```json
     {
       "mcpServers": {
         "docknotes": {
           "command": "npx",
           "args": ["-y", "docknotes-mcp@0.1.0"],
           "env": { "DOCKNOTES_TOKEN": "<seu_token>" }
         }
       }
     }
     ```
3. Reinicie o agente e confirme que as ferramentas `docknotes` aparecem (no Claude Code: `/mcp`).

> [!CAUTION]
> **Nunca** commite o token (`dnt_live_...`) em arquivos do repositório (`.mcp.json`, `.env`, skills, docs). Se vazar, revogue em **Meu Perfil → API Tokens → Revogar** e gere outro.

---

## 1. Referências Fixas do Projeto

| Item | Valor |
| :--- | :--- |
| Workspace | `Saas nutrição` — `cmlv5c3f20000mw1dhwcllqz8` |
| Projeto | `Saas de Nutrição` (prefixo **SAASN**) — `cmlv66iup0006mw1ddy9evo9a` |
| Colunas do board | `Backlog` (default) → `A fazer` → `Fazendo` → `Concluído` (coluna `isDone`) |

Se algum ID deixar de funcionar, redescubra com `list_workspaces` → `list_projects(workspaceId)`.

### Mapeamento de Campos (UI ↔ MCP)

| Categoria na UI | `type` | | Prioridade na UI | `priority` |
| :--- | :--- | --- | :--- | :--- |
| Épico | `EPIC` | | Crítica | `CRITICAL` |
| História | `STORY` | | Alta | `HIGH` |
| Tarefa | `TASK` | | Média | `MEDIUM` |
| Sub-task | `SUB_TASK` | | Baixa | `LOW` |
| Bug | `BUG` | | (sem prioridade) | `NONE` |
| Débito Técnico | `TECH_DEBT` | | | |
| Spike | `SPIKE` | | | |
| Hotfix | `HOTFIX` | | | |
| Teste | `TEST` | | | |

---

## 2. Ferramentas Disponíveis (`docknotes-mcp@0.1.0`)

| Ferramenta | Uso |
| :--- | :--- |
| `list_workspaces` / `list_projects(workspaceId)` | Descobrir IDs. |
| `get_board(projectId)` | Colunas (`columnId`, `isDone`) + itens resumidos (`id`, `number`, `title`, `type`, `priority`). |
| `search_work_items(projectId, query)` | Busca **apenas no título**, mas devolve o card **completo**: descrição (blocos), `assignees`, `labels`, `checklists`, `links`, coluna, `sprintId`, `customFields`. **Use esta para ler cards.** |
| `get_work_item(itemId)` | ⚠️ Em `0.1.x` volta vazio (`assignees: []`, `descriptionMarkdown: ""`). Não confie; leia via `search_work_items`. |
| `create_work_item(projectId, title, type, priority?, descriptionMarkdown?, storyPoints?)` | Cria o card na coluna default (`Backlog`). |
| `update_work_item(itemId, ...)` | Título, tipo, prioridade, descrição (sobrescreve), story points, `startDate`/`dueDate` (ISO). |
| `move_work_item(itemId, columnId)` | Move entre colunas. ⚠️ Passe sempre `columnId` (de `get_board`): com `columnName` responde 404 (`/projects/undefined/columns`). |
| `add_comment(itemId, text)` | Comentário no card. |

### Limitações Conhecidas (o MCP **não** faz)
- Definir/alterar **Responsáveis**, **Participantes**, **Sprint** ou **Labels**.
- Ler **Comentários & Atividade** e **Sub-tasks** do card (checklists vêm em `search_work_items`).
- Buscar pelo código `SAASN-XX` diretamente.

Nesses casos, **peça ao humano** para ajustar/colar a informação pela UI do DockNotes. Automação de navegador (Claude in Chrome / subagente `browser` do Antigravity) só como último recurso e **com pedido explícito do usuário**. Nunca invente o conteúdo de um card que não foi lido.

---

## Fluxo 1 — Criar Nova Tarefa

Use somente **após** a especificação (`especificar-task`) estar **aprovada pelo usuário no chat**, com categoria, prioridade, datas e responsáveis definidos.

1. `create_work_item` com:
   - `projectId`: `cmlv66iup0006mw1ddy9evo9a`
   - `title`: título da task mastigada
   - `type` / `priority`: conforme tabela de mapeamento
   - `descriptionMarkdown`: o corpo completo da descrição gerada pela `especificar-task`
2. Se houver datas: `update_work_item(itemId, startDate, dueDate)` em ISO (`2026-12-01T00:00:00Z`).
3. Retorne ao usuário o número criado (`SAASN-<number>`) e o título.
4. **Responsáveis/Participantes/Sprint**: o MCP não define. Informe ao usuário quem deve ser atribuído (código: **Jeffson** e/ou **Kevin**; infra/servidor/deploy/gateway externo: **Talles**) para ele ajustar na UI.

---

## Fluxo 2 — Ler Contexto e Iniciar Tarefa (`SAASN-XX`)

1. **Localizar o card**: `get_board(projectId)` e encontre o item com `number == XX` (ou `search_work_items` pelo título). Guarde o `id` (cuid).
2. **Ler detalhes**: `search_work_items(projectId, <trecho do título>)` → título, tipo, prioridade, coluna, `assignees`, `checklists` e a descrição (array de blocos; leia os `text`). Não use `get_work_item` (volta vazio).
   - Se o card tiver comentários relevantes (ou a descrição for curta demais), peça ao usuário para colar esse conteúdo — o MCP não os retorna.
3. **Trava de Responsável**: siga a regra 1 abaixo usando o campo `assignees`.
4. **Iniciar**: `move_work_item(id, columnId: <id da coluna "Fazendo" em get_board>)`.

### Regras Inegociáveis de Governança no Board
1. **Verificação Obrigatória de Responsável**:
   - Ao atuar para o Jeffson, o agente **SÓ PODE iniciar/codificar uma issue se `Jeffson Luiz Oliveira de Lima Santos` estiver em `assignees`**.
   - Se estiver atribuída exclusivamente a outro integrante (ex.: somente Kevin ou somente Talles), **PARE IMEDIATAMENTE**, avise quem é o responsável e **não modifique nem o card nem o código** (salvo ordem expressa do usuário para assumir).
2. **Movimentação de Coluna**:
   - **Ao iniciar o desenvolvimento**: mover para **`Fazendo`**.
   - **PROIBIDO mover para `Concluído`** (ou qualquer coluna com `isDone: true`). Essa validação é exclusiva do humano responsável após code review.
   - Ao abrir o PR, opcionalmente (se o usuário pedir) registre o link com `add_comment`.
3. **Escrita no board é ação visível ao time**: criar card, sobrescrever descrição (`update_work_item` com `descriptionMarkdown` substitui o texto inteiro) e comentar exigem que o usuário tenha pedido/aprovado no chat.

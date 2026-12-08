# Regra 04 — Padrão de Branches (GitFlow), Commits e CI/CD

## 0. A `main` é Manual (Regra Inegociável para Agentes de IA)
- **Nenhum agente de IA (Claude Code, Antigravity ou outro) pode, em hipótese nenhuma**, abrir Pull Request com base `main`, fazer merge de qualquer branch na `main`, dar push na `main` ou criar/alterar commits diretamente nela.
- A `main` é produção e só é manuseada **manualmente por um humano** do time (abertura do PR `develop → main`, PR de `hotfix/*`, revisão e merge).
- Todo PR aberto por agente usa **sempre `develop` como base**, mesmo que um comando, botão do app, skill ou sugestão automática indique `main`. Se o pedido exigir mexer na `main`, o agente para e devolve a ação ao humano.

## 1. Estratégia de Branches (GitFlow Oficial)
- `main`: Branch de produção protegida e de **manuseio exclusivamente manual** (seção 0). **Só aceita Pull Requests vindos de `develop` ou `hotfix/*`** (validado automaticamente pelo GitHub Actions).
- `develop`: Branch principal de integração de desenvolvimento. Todas as novas features, correções e refatorações devem partir da `develop` e abrir Pull Request de volta para a `develop`.
- Branches de trabalho (criadas a partir da `develop`):
  - `feat/<modulo>-<descricao-curta>` (ex.: `feat/medidas-composicao-corporal`)
  - `fix/<modulo>-<descricao-curta>` (ex.: `fix/plano-medida-caseira`)
  - `refactor/<modulo>-<descricao-curta>` (ex.: `refactor/web-clean-services`)
  - `test/<modulo>-<descricao-curta>` (ex.: `test/exames-service-unit`)
  - `chore/<descricao-curta>` (ex.: `chore/ci-github-actions`)
- Branches de correção crítica em produção (criadas a partir da `main`):
  - `hotfix/<descricao-curta>` (ex.: `hotfix/corrige-auth-prod`) — única exceção além da `develop` que pode abrir PR direto para a `main` (devendo também ser mergeada de volta na `develop`). O agente pode preparar a branch e o commit, mas **o PR para a `main` é aberto e mergeado manualmente pelo humano**.

## 2. Padrão de Mensagens de Commit (Conventional Commits)
Sempre escreva commits em português claro no formato:
`<tipo>(<escopo>): <descrição no imperativo sem ponto final>`

Tipos permitidos:
- `feat`: Nova funcionalidade clínica ou de sistema
- `fix`: Correção de bug
- `refactor`: Refatoração de código sem alterar comportamento externo
- `test`: Adição ou correção de testes unitários/E2E
- `docs`: Alterações em documentação, `AGENTS.md`, rules ou skills
- `chore`: Configurações de build, CI, dependências

## 3. Gate de Qualidade (CI — GitHub Actions)
O workflow `.github/workflows/ci.yml` valida automaticamente qualquer Push ou Pull Request:
0. Validação de GitFlow (`develop` ou `hotfix/*` → `main`)
1. Geração do Prisma Client (`npm run db:generate --workspace=@nutricao/api`)
2. TypeScript Typecheck em todos os pacotes (`npm run lint`)
3. Suíte completa de Testes Unitários (`npm test`)
4. Build completo de produção (`npm run build`)

Nenhuma alteração deve ser considerada pronta sem que todos os passos passem localmente sem erros.

## 4. Code Review Obrigatório (Proteção de Branches)
- **PR para `develop`**: exige **1 aprovação de outra pessoa** (o autor não aprova o próprio PR) e a CI verde. Combinado do time: PR do Jeffson (`jeff-ao`) é revisado pelo Kevin (`Kevinxzzz`) e vice-versa.
- **PR para `main`**: aberto **somente por um humano**, exige aprovação de **`@sparkgestaoplataforma-dot`** (code owner definido em `.github/CODEOWNERS`) e a CI verde.
- Essas travas são configuradas no GitHub (rulesets/branch protection) pelo dono do repositório; o agente **nunca** aprova nem faz merge de PR sem pedido explícito do usuário, e **nunca** abre nem mergeia PR na `main`, mesmo com pedido (seção 0).

## 5. Descrição de Pull Request (Code Review)
- O template oficial fica em `.github/pull_request_template.md` (sem dependência de GitHub Issues).
- Ao finalizar qualquer branch e fazer `git push`, utilize a skill `.agents/skills/gerar-descricao-pr/SKILL.md` para entregar ao usuário o Markdown preenchido com os critérios validados, comandos executados e avisos de migration para colar no PR.

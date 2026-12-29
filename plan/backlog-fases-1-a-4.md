# NutriSaaS — Backlog Executável (Fase 0.3 a Fase 4)

Complemento da `plan/ordem-de-guerra-nutrisaas.md` (seção 5). Cada task abaixo é **1 PR** saindo da `develop`, no formato da skill `especificar-task`. A **Fase 0.3** e a **Fase 1** estão no contrato completo, prontas para virar card; as Fases 2 a 4 estão no contrato resumido e serão refinadas (`especificar-task`) quando a fase anterior estiver mergeada.

> **Última sincronização: 2026-12-21.** Status conferido com os PRs mergeados até o #59 e com o board: Fase 0.3 (exceto a 0.3c) e Fase 1 entregues, F2.1 e F2.2 entregues, cards da Fase 2 e débitos técnicos na seção 0.4; F2.3 sem `featureGuard` (decisão de 2026-12-17). Antes: decisões do interrogatório de 2026-12-07: perfil `PROPRIETARIO`, ADMIN como gestor operacional, planos Gratuito/Plus/Pro, Operador da Plataforma, renome `AceiteTermo`, período de adaptação de 60 dias. Em 2026-12-09, depois da revisão dos PRs #33 (SAASN-188) e #35 (SAASN-195): linha de pacientes na matriz (0.3a.2) e ajustes de front na 0.3a.1.

Convenções que valem para todas as tasks:
- Erro de validação Zod responde **`422`** (é o que o `errorHandler` faz hoje), não `400`.
- Código de erro estável vai no campo **`codigo`** da resposta (`AppError(message, status, codigo)` + `CODIGOS_ERRO` em `packages/shared/src/constants/erros.ts`), não `code`.
- Migrations: gerar com `npx prisma migrate diff --from-schema <schema da develop> --to-schema prisma/schema.prisma --script -o <arquivo>` (o `--from-schema-datamodel` não existe mais no Prisma 7) e conferir o SQL à mão. Dados (catálogo, *backfill*) vão **dentro da migration**, nunca no `prisma/seed.ts` (o seed só roda em dev).
- **Não há clínicas em produção**: *backfills* existem só para não quebrar o dev e o seed (a `stage` não está em uso por enquanto).
- Contagens e checagens sujeitas a corrida rodam dentro de `comTravaDaClinica(clinicaId, async (tx) => ...)` (`apps/api/src/modules/vinculos/infra/vinculos.service.ts`, SAASN-219), que abre a transação e trava a linha da clínica com `FOR NO KEY UPDATE` antes do callback; o `assertQuota` só aceita o `TransacaoTravada` que ele entrega. Toda gravação do callback vai pelo mesmo `tx`, e o wrapper nunca roda dentro de outra transação. Os contratos das tasks já entregues abaixo citam `travarClinica`/`FOR UPDATE`, o nome da época.

---

## 0. Pré-requisitos e Decisões

### 0.1. Pré-requisitos

| # | Item | Situação |
| :--- | :--- | :--- |
| P1 | Merge do #24 (SAASN-184) e do #27 (SAASN-190) | ✅ mergeados em 2026-12-07 |
| P2 | Merge do #28 (SAASN-175) | ✅ mergeado em 2026-12-07 |
| P3 | SAASN-197 (corrida no `excluirUsuario`) | Substituído pela 0.3a.1/0.3a.2: com o proprietário intocável, a regra do último ADMIN deixa de existir |
| P4 | Atribuir responsáveis nos cards da Fase 0.3 e da Fase 1 | Cards criados (SAASN-200 a 210, ver 0.4); atribuição pelo humano na UI do DockNotes |
| P5 | Consulta de clínicas órfãs em produção | Removido: não há clínicas em produção |

### 0.2. Decisões Tomadas (interrogatório de 2026-12-07)

| # | Decisão | Resultado |
| :--- | :--- | :--- |
| D1 | Preços | Gratuito R$ 0; **Plus R$ 39,90**; **Pro R$ 109,90**. Plus e Pro ativos (venda manual); add-ons com `ativo = false` até o gateway. Preço dos add-ons em aberto (A2). |
| D2 | Pacotes de assento | `+5` por unidade, sem teto. ⚠️ Futuro: quantidade exata com desconto por volume e pacotes editáveis pelo operador (A1). |
| D3 | Cortesia soma ou substitui | Vale o **maior** entre o plano e a cortesia mais recente, por chave (revisto em 2026-12-28, SAASN-248; antes, substituía). `validoAte` com data ou nulo (indeterminada). |
| D4 | Proprietário no modo AUTONOMO | Resolvido pelo perfil `PROPRIETARIO`: no AUTONOMO é o único vínculo. |
| D5 | Clínicas acima da cota | Não há clínicas em produção. Reduções futuras não causadas pela clínica têm **período de adaptação de 60 dias** (F3.8). Cancelamento/inadimplência: downgrade suave sem prazo extra (F4.3). |
| D6 | "Contratar" antes do gateway | Abre o WhatsApp comercial; ativação manual. |
| D7 | Gateway | Spike **SAASN-198** (Talles). SAASN-154 bloqueado por ele. |

### 0.3. Decisões em Aberto
Ver a seção 6 do plano (A1 a A6).

### 0.4. Cards no DockNotes (Fase 0.3 e Fase 1 criados em 2026-12-09; Fase 2 em 2026-12-17; F2.5, F2.6, F3.1 e F3.2 em 2026-12-22)

| Task | Card | Responsável / status (2026-12-21) |
| :--- | :--- | :--- |
| 0.3a.1 | SAASN-200 | Jeffson — ✅ PR #37 |
| 0.3a.2 | SAASN-201 | Jeffson — ✅ PRs #38/#40 |
| 0.3a.3 | SAASN-202 | Jeffson — ✅ PR #41 |
| 0.3b | SAASN-203 | Kevin — ✅ feito no PR #43, junto da F1.1 (SAASN-205) |
| 0.3c | SAASN-204 | Kevin — pendente |
| F1.1 | SAASN-205 | Kevin — ✅ PR #43 |
| F1.2 | SAASN-206 | Kevin — ✅ PR #45 |
| F1.3 | SAASN-207 | Jeffson — ✅ PR #48 |
| F1.4 | SAASN-208 | Jeffson — ✅ PR #49 (na develop pelo #52) |
| F1.5 | SAASN-209 | Jeffson — ✅ PR #51 (na develop pelo #52) |
| F1.6 | SAASN-210 | Kevin — ✅ PR #55 |
| F2.1 | SAASN-220 | Jeffson — ✅ PR #54 |
| F2.2a (planos e alimentos) | SAASN-221 | Jeffson — ✅ PR #56 |
| F2.2b (questionários) | SAASN-222 | Jeffson — ✅ PR #59 |
| F2.3 | SAASN-223 | Kevin — pendente (depois do 224) |
| F2.4 | SAASN-224 | Kevin — pendente; pré-requisito para `develop` → `main` |
| F2.5 | SAASN-236 | Jeffson — ✅ PR #70 |
| F2.6 | SAASN-237 | Jeffson — ✅ PR #72 |
| F3.1 | SAASN-238 | Jeffson — pendente |
| F3.2 | SAASN-239 | Jeffson — pendente |

Os cards da F3.1 e da F3.2 foram criados antes do fim da Fase 2, a pedido do Jeffson (2026-12-22), para adiantar o backoffice enquanto a F2.3 e a F2.4 seguem com o Kevin.

Correções e débitos técnicos que nasceram das revisões:

| Card | Assunto | Status (2026-12-21) |
| :--- | :--- | :--- |
| SAASN-212 | CI falha com rota fora da matriz de autorização | ✅ PR #46 |
| SAASN-213 | Editar a própria linha / perfil com identidade compartilhada | ✅ PR #44 |
| SAASN-214 | Reler o perfil do ator dentro da trava | ✅ PR #47 |
| SAASN-215 | Aba Usuários para quem não gerencia usuários | ✅ PR #42 |
| SAASN-216 | NUTRICIONISTA não exclui exame base | PR #60 aberto |
| SAASN-217 | `roleGuard` antes do `validate` em `/usuarios` | ✅ PR #58 |
| SAASN-218 | Limiter próprio por rota pública | ✅ PR #57 |
| SAASN-219 | `comTravaDaClinica` + `FOR NO KEY UPDATE` | ✅ PR #53 |
| SAASN-225 | Endurecer a trava (clínica inexistente → 404, `clinicaId` da contagem conferido, limites só pela `TransacaoTravada`, P2028 → 503) | PR #69 (empilhado no #65) |
| SAASN-226 | Postgres na CI + suíte de integração de concorrência | Backlog |
| SAASN-227 | Não referenciar alimento excluído em plano ou modelo | Backlog |
| SAASN-228 | Validar a regra de interpretação antes de clonar | PR #61 aberto |
| SAASN-229 | Web oferece ações de exame base que a API recusa | Backlog |
| SAASN-230 | Pontuação inteira nas regras de interpretação | Backlog |
| SAASN-240 | Alimento excluído em uso continua ocupando a vaga | ✅ PR #71 |
| SAASN-241 | Liberar a vaga presa em plano de paciente inativo (API) | Jeffson — em andamento (2026-12-26) |
| SAASN-242 | Mostrar as vagas presas no modal de limite (Web) | Backlog; depende do 241 e do 224 |

---

## Fase 0.3 — Proprietário da Clínica e Renome `AceiteTermo`

Ordem e paralelismo:

```mermaid
flowchart LR
    A1["0.3a.1 Perfil PROPRIETARIO"] --> A2["0.3a.2 Nova matriz (ADMIN rebaixado)"]
    A2 --> A3["0.3a.3 Transferência de propriedade"]
    A1 --> C["0.3c Criar nova clínica"]
    B["0.3b Renome AceiteTermo"]
    A1 --> F1["Fase 1"]
    B --> F1
```

A 0.3b não depende das outras e pode correr em paralelo (outra pessoa). Atenção só à ordem das migrations: quem mergear depois regenera o nome da pasta da migration com timestamp posterior.

---

### 0.3a.1 — [Usuarios/Auth] Criar o perfil PROPRIETARIO e reconhecê-lo nos guards

- **Categoria**: Tarefa · **Prioridade**: Alta · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: nada (develop atual)

#### Contexto e Objetivo
Toda clínica passa a ter exatamente um vínculo `PROPRIETARIO`: o dono e responsável financeiro, que pode tudo dentro da clínica. Nesta task o proprietário passa a existir, é reconhecido por todos os guards como profissional clínico com poder total e fica **intocável** (ninguém o exclui, inativa ou troca o perfil). As permissões do `ADMIN` ainda não mudam (isso é a 0.3a.2).

#### Escopo Fechado de Arquivos
- **Criar/Editar**:
  - `apps/api/prisma/schema.prisma` (`enum Perfil` ganha `PROPRIETARIO`; comentário `///` no `ClinicaUsuario` documentando o índice parcial)
  - `apps/api/prisma/migrations/<ts>_perfil_proprietario/migration.sql` — **só** `ALTER TYPE "Perfil" ADD VALUE 'PROPRIETARIO';` (o Postgres não deixa usar um valor de enum na mesma transação em que ele foi criado)
  - `apps/api/prisma/migrations/<ts+1>_backfill_proprietario/migration.sql` — *backfill* + índice único parcial
  - `apps/api/prisma/seed.ts` (o responsável de cada clínica demo vira `PROPRIETARIO`)
  - `packages/shared/src/constants/enums.ts` (`Perfil.PROPRIETARIO`)
  - `apps/api/src/shared/middlewares/auth.ts` (`roleGuard`: `PROPRIETARIO` sempre passa)
  - `apps/api/src/shared/middlewares/clinicalGuard.ts` (`PROPRIETARIO` tem acesso clínico)
  - `apps/api/src/modules/vinculos/infra/vinculos.service.ts` (helper `travarClinica(tx, clinicaId)` extraído de `garantirOutroAdminAtivo`; constante `PERFIS_CLINICOS = ['PROPRIETARIO', 'ADMIN', 'NUTRICIONISTA']`)
  - Perfis de atendimento e checagens de "ADMIN ou NUTRICIONISTA": `agenda/infra/agenda.service.ts` (`PERFIS_ATENDIMENTO`), `agenda/infra/agenda.controller.ts`, `dashboard/infra/dashboard.controller.ts`, `dashboard/infra/dashboard.service.ts`, `planos-alimentares/infra/planos-alimentares.service.ts` (`isAdmin`), `usuarios/infra/usuarios.service.ts` (`pegarTodosNutricionistas`)
  - `apps/api/src/modules/usuarios/infra/usuarios.service.ts` (`excluirUsuario`, `editarUsuario`: vínculo `PROPRIETARIO` → `403`)
  - `apps/api/src/modules/clinica/infra/clinica.service.ts` (`perfilDoResponsavel` some: o criador vira sempre `PROPRIETARIO`; `alterarModoClinica` não altera perfil e exige, para ir a `AUTONOMO`, que o único vínculo ativo seja o do proprietário)
  - Web: `apps/web/src/hooks/useClinicalAccess.ts`, `apps/web/src/pages/Configuracoes/ConfigPage.tsx` (`isAdmin` inclui o proprietário), `apps/web/src/pages/Configuracoes/Usuarios/permissoesUsuarios.ts` (proprietário com os poderes atuais do ADMIN; linha do proprietário sem "Excluir" nem troca de perfil), rótulo "Proprietário" onde o perfil é exibido (`UsuariosConfig.tsx`, `SelecionarClinicaPage.tsx`)
  - Web, edição da linha do proprietário em Configurações → Usuários (`UsuariosConfig.tsx` e, se o SAASN-188/PR #33 já estiver na develop, `formularioUsuario.ts`, que valida a edição com `updateUsuarioSchema`): o campo de perfil fica oculto e o `perfil` **não** é enviado (é opcional na edição). Sem isso o formulário recusa `PROPRIETARIO` e o proprietário não consegue salvar os próprios dados.
  - Web, demais checagens de `'ADMIN'` que precisam incluir o proprietário: `pages/Agenda/AgendaPage.tsx`, `pages/Dashboard/DashboardPage.tsx`, `pages/Configuracoes/Convenios/ConveniosConfig.tsx`, `pages/Pacientes/Listagem/PacientesPage.tsx` (`podeCadastrarDefault`), `pages/Pacientes/Prontuario/components/planoAlimentarHelpers.ts` e, se o SAASN-195/PR #35 já estiver na develop, `pages/Pacientes/Listagem/anonimizacaoPaciente.ts` (`podeAnonimizarPaciente`).
  - Testes: `clinicalGuard.spec.ts`, `authMiddleware.spec.ts`, `usuarios.service.spec.ts`, `clinica.service.spec.ts`, `agenda.service.spec.ts`, `permissoesUsuarios.spec.ts`, `clinical-authorization.spec.ts` (acrescentar o perfil na matriz)
- **Fora do escopo**: rebaixar o ADMIN e remover a regra do último ADMIN (0.3a.2); transferência (0.3a.3); regra 02 / `AGENTS.md` (atualizados na 0.3a.2, com a matriz completa).

#### Contratos de Dados
- **Prisma**: `enum Perfil { PROPRIETARIO ADMIN NUTRICIONISTA SECRETARIA }`.
- **Backfill (SQL, segunda migration)**:
  1. Clínicas `CLINICA`: o vínculo `ADMIN` ATIVO com menor `criado_em` vira `PROPRIETARIO`.
  2. Clínicas `AUTONOMO`: o vínculo ATIVO (`NUTRICIONISTA`) vira `PROPRIETARIO`.
  3. `CREATE UNIQUE INDEX "clinica_usuario_um_proprietario" ON "clinica_usuario" ("clinica_id") WHERE "perfil" = 'PROPRIETARIO';`
  4. Conferência: `SELECT c.id FROM clinicas c WHERE NOT EXISTS (SELECT 1 FROM clinica_usuario cu WHERE cu.clinica_id = c.id AND cu.perfil = 'PROPRIETARIO')` deve voltar vazio no dev.
- **Zod**: `createUsuarioSchema` e `updateUsuarioSchema` **não** aceitam `PROPRIETARIO` (o perfil só nasce no onboarding, na criação de clínica e na transferência). O tipo `Perfil` exportado inclui o valor novo.

#### Matriz de Segurança, Multi-Tenancy e Plano
- `roleGuard(...)`: `PROPRIETARIO` passa sempre; rotas exclusivas do proprietário usarão `roleGuard('PROPRIETARIO')` (0.3a.2).
- `clinicalGuard`: `PROPRIETARIO`, `ADMIN` e `NUTRICIONISTA`; `SECRETARIA` continua `403` no modo `CLINICA`.
- `SECRETARIA` continua sem poder mexer em usuário clínico: `garantirPermissaoSobrePerfil` já trata qualquer perfil ≠ `SECRETARIA` como clínico; cobrir com teste.
- Excluir, inativar ou trocar o perfil do vínculo `PROPRIETARIO` → `403` "O proprietário da clínica não pode ser alterado", checado no service dentro da transação, depois de `travarClinica`.
- Entitlements: nenhum (a contagem de assentos com o proprietário entra na F1.4).

#### Plano de Testes (TDD)
- [ ] `roleGuard deve deixar o PROPRIETARIO passar mesmo sem estar na lista de perfis`
- [ ] `clinicalGuard deve permitir PROPRIETARIO e bloquear SECRETARIA no modo CLINICA`
- [ ] `deve gravar o criador da clínica como PROPRIETARIO no onboarding (CLINICA e AUTONOMO)`
- [ ] `deve manter o perfil PROPRIETARIO ao trocar o modo da clínica`
- [ ] `deve recusar ir para AUTONOMO quando houver outro vínculo ativo além do proprietário` (`400`)
- [ ] `deve retornar 403 ao excluir ou trocar o perfil do PROPRIETARIO (ator ADMIN)`
- [ ] `deve permitir ao PROPRIETARIO editar os próprios dados pessoais sem alterar o perfil`
- [ ] `deve retornar 403 quando a SECRETARIA tentar editar o PROPRIETARIO`
- [ ] `deve recusar PROPRIETARIO no payload de criar/editar usuário` (`422`)
- [ ] `deve listar o PROPRIETARIO entre os profissionais de atendimento da agenda`
- [ ] Web: `não deve exibir excluir nem troca de perfil na linha do proprietário`
- [ ] Web: `deve salvar a edição da linha do proprietário sem enviar o perfil`

#### Critérios de Aceite
- [ ] As duas migrations aplicam do zero (`prisma migrate reset`) e sobre a develop; a conferência do *backfill* volta vazia.
- [ ] Nenhum `'ADMIN'` solto que signifique "profissional clínico" sem incluir o `PROPRIETARIO` (`grep -rnE "'ADMIN'|\"ADMIN\"" apps/api/src apps/web/src`).
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### 0.3a.2 — [Usuarios/Clinica] Aplicar a nova matriz de permissões (ADMIN como gestor operacional)

- **Categoria**: Tarefa · **Prioridade**: Alta · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: 0.3a.1

#### Contexto e Objetivo
Com o proprietário existindo, o `ADMIN` é rebaixado a gestor operacional: deixa de editar a clínica, trocar o modo e mexer em outros ADMINs. As regras do "último ADMIN" e do "único usuário" saem, porque a clínica sempre tem o proprietário. A matriz completa (seção 2.2 do plano) passa a valer na API, na tela e nas regras dos agentes.

#### Escopo Fechado de Arquivos
- **Criar/Editar**:
  - `apps/api/src/modules/clinica/infra/clinica.routes.ts` (`PUT /` e `PUT /tipo` → `roleGuard('PROPRIETARIO')`)
  - `apps/api/src/modules/usuarios/infra/usuarios.service.ts` (`garantirPermissaoSobrePerfil` com 4 perfis; remover `garantirOutroAdminAtivo` e as checagens de último ADMIN e de único usuário em `excluirUsuario`)
  - `apps/api/src/modules/usuarios/infra/usuarios.routes.ts` (exclusão continua `roleGuard('ADMIN')`; o proprietário passa pelo `roleGuard`; a restrição por alvo fica no service)
  - `apps/web/src/pages/Configuracoes/Usuarios/permissoesUsuarios.ts` + spec, `UsuariosConfig.tsx`, `apps/web/src/pages/Configuracoes/ConfigPage.tsx` (abas de dados da clínica e de modo só para o proprietário)
  - `apps/api/src/modules/pacientes/infra/pacientes.routes.ts` (`DELETE /:id`, que encerra o vínculo, passa a `roleGuard('ADMIN')`; a anonimização do SAASN-195 já usa `roleGuard('ADMIN')`) e `apps/web/src/pages/Pacientes/Listagem/PacientesPage.tsx` (botão "Excluir" só para `PROPRIETARIO` e `ADMIN`; no modo `AUTONOMO`, para o único usuário)
  - `.agents/rules/02-regras-negocio-seguranca.md` (seção 3 reescrita com a tabela da matriz, incluindo as linhas de pacientes; remover a regra do último ADMIN; no §4.1.6, quem anonimiza passa a ser "o `PROPRIETARIO` ou o `ADMIN`", se o SAASN-195 já estiver na develop) e `AGENTS.md` (seção 3, item 3)
  - Testes: `usuarios.service.spec.ts`, `clinica.controller.spec.ts`, `clinica.service.spec.ts`, `clinical-authorization.spec.ts` (exclusão de paciente por perfil)
- **Fora do escopo**: transferência (0.3a.3); `/assinaturas` (Fase 1/2 já nasce com `roleGuard('PROPRIETARIO')` nas rotas financeiras).

#### Contratos de Dados
- **Prisma**: nenhuma alteração.
- **Perfis que cada ator pode conceder/editar/excluir** (service e `permissoesUsuarios.ts` iguais):
  - `PROPRIETARIO` → `ADMIN`, `NUTRICIONISTA`, `SECRETARIA`
  - `ADMIN` → `NUTRICIONISTA`, `SECRETARIA` (nunca concede `ADMIN`, nunca edita/exclui um `ADMIN`)
  - `SECRETARIA` → só cria/edita `SECRETARIA` (sem mudança; não exclui)
  - Alvo `PROPRIETARIO` → ninguém (só ele mesmo, nos próprios dados pessoais)

#### Matriz de Segurança, Multi-Tenancy e Plano
- `ADMIN` em `PUT /clinica` ou `PUT /clinica/tipo` → `403`.
- `ADMIN` concedendo `ADMIN`, editando ou excluindo um `ADMIN` → `403`.
- Travas no service (`garantirPermissaoSobrePerfil`), não só na rota.
- Pacientes: `NUTRICIONISTA` ou `SECRETARIA` em `DELETE /pacientes/:id` → `403` no modo `CLINICA`; cadastrar e editar a ficha seguem abertos a todos os perfis.
- No modo `AUTONOMO` só existe o proprietário; nada muda para ele.

#### Plano de Testes (TDD)
- [ ] `deve retornar 403 quando ADMIN editar dados da clínica ou trocar o modo`
- [ ] `deve permitir ao PROPRIETARIO editar dados da clínica e trocar o modo`
- [ ] `deve retornar 403 quando ADMIN conceder o perfil ADMIN`
- [ ] `deve retornar 403 quando ADMIN editar ou excluir outro ADMIN`
- [ ] `deve permitir ao ADMIN criar, editar e excluir NUTRICIONISTA e SECRETARIA`
- [ ] `deve permitir ao PROPRIETARIO conceder ADMIN e excluir um ADMIN`
- [ ] `deve permitir excluir o último ADMIN da clínica` (a regra antiga saiu)
- [ ] `deve retornar 403 quando NUTRICIONISTA ou SECRETARIA excluir paciente no modo CLINICA`
- [ ] `deve permitir ao PROPRIETARIO e ao ADMIN excluir paciente`
- [ ] Web: `não deve exibir Excluir paciente para NUTRICIONISTA e SECRETARIA no modo CLINICA`
- [ ] Web: `perfis concedíveis por ator seguem a matriz` (`permissoesUsuarios.spec.ts`)

#### Critérios de Aceite
- [ ] Regra 02 e `AGENTS.md` descrevem exatamente a matriz implementada (tabela única na regra 02).
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### 0.3a.3 — [Clinica] Transferência de propriedade pelo proprietário

- **Categoria**: Tarefa · **Prioridade**: Média · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: 0.3a.2

#### Contexto e Objetivo
O proprietário pode passar a clínica para outro profissional da equipe (venda, saída do sócio). Quem recebe vira `PROPRIETARIO` e o antigo dono vira `ADMIN`, numa única transação. A transferência feita pelo Operador da Plataforma (suporte) fica para a F3.3, reaproveitando o mesmo service.

#### Escopo Fechado de Arquivos
- **Criar/Editar**:
  - `packages/shared/src/schemas/clinica.schema.ts` (`transferirPropriedadeSchema`)
  - `apps/api/src/modules/clinica/infra/clinica.routes.ts`, `clinica.controller.ts`, `clinica.service.ts` (`transferirPropriedade(clinicaId, atorId, destinoUsuarioId)`)
  - `apps/web/src/services/clinica.ts` + tela (botão "Transferir propriedade" em Configurações, só para o proprietário, com confirmação explícita)
  - Testes: `clinica.service.spec.ts`, `clinica.controller.spec.ts`
- **Fora do escopo**: transferência pelo operador (F3.3); e-mail de aviso.

#### Contratos de Dados
- `POST /api/clinica/proprietario` com body `{ usuarioId: string (uuid) }`.
- Service em `$transaction`: `travarClinica(tx, clinicaId)` → destino precisa ter vínculo **ATIVO** nesta clínica com perfil **clínico** (`ADMIN` ou `NUTRICIONISTA`; transferir para `SECRETARIA` daria acesso a prontuário a quem não é profissional de saúde, mesmo motivo do SAASN-175) → destino vira `PROPRIETARIO`, ator vira `ADMIN`.
- O efeito é imediato: o `authMiddleware` resolve o perfil do vínculo a cada requisição. O web invalida os dados da sessão/usuário após o sucesso.

#### Matriz de Segurança, Multi-Tenancy e Plano
- `authMiddleware` + `roleGuard('PROPRIETARIO')` + `validate(transferirPropriedadeSchema)`.
- Destino sem vínculo ATIVO nesta clínica → `404`; destino `SECRETARIA` → `400`; destino = o próprio proprietário → `400`.

#### Plano de Testes (TDD)
- [ ] `deve transferir a propriedade e rebaixar o antigo dono a ADMIN na mesma transação`
- [ ] `deve retornar 403 quando ADMIN tentar transferir`
- [ ] `deve retornar 404 quando o destino não tiver vínculo ativo nesta clínica`
- [ ] `deve retornar 400 quando o destino for SECRETARIA ou o próprio proprietário`
- [ ] `deve rejeitar payload inválido via Zod` (`422`)
- [ ] `deve manter exatamente um PROPRIETARIO na clínica após a transferência`

#### Critérios de Aceite
- [ ] Zero `api.*` direto em `.tsx`.
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### 0.3b — [Consentimentos] Renomear AssinaturaTermo para AceiteTermo

> ✅ **Entregue no PR #43** (branch da F1.1, SAASN-205), pela migration `20261215120000_renomeia_aceite_termo`. Além do escopo abaixo, os identificadores internos que diziam "assinatura" para o termo também viraram "aceite" (`aceiteId`, `validarPartesAceite`, `tokenAceiteSchema`); rotas, payloads e chaves de idempotência dos e-mails não mudaram.

- **Categoria**: Débito Técnico · **Prioridade**: Média · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: nada (pode correr em paralelo à 0.3a)

#### Contexto e Objetivo
"Assinatura" passa a significar só a relação comercial da clínica (plano, add-ons, faturas). O aceite do termo de compartilhamento pelo paciente vira `AceiteTermo`. Renome completo — model, tabela, enum, relações, services, testes e regras — **sem perder dados e sem mudar comportamento**.

#### Escopo Fechado de Arquivos
- **Criar/Editar**:
  - `apps/api/prisma/schema.prisma` (`model AceiteTermo` com `@@map("aceites_termos")`; `enum StatusAceiteTermo`; relações `assinaturasTermos` → `aceitesTermos`, `solicitacoesTermos` → `solicitacoesAceites`, nomes de `@relation` `assinatura*` → `aceite*`)
  - `apps/api/prisma/migrations/<ts>_renomeia_aceite_termo/migration.sql`
  - `packages/shared/src/constants/enums.ts`, `packages/shared/src/schemas/consentimento.schema.ts`
  - `apps/api/src/modules/consentimentos/infra/consentimentos.service.ts`, `apps/api/src/modules/vinculos/infra/vinculos.service.ts`
  - Specs que citam o nome: `consentimento-rotas.spec.ts`, `clinical-authorization.spec.ts`, `consentimentos.service.spec.ts`, `vinculos.service.spec.ts`, `avaliacoes.service.spec.ts`, `exames.service.spec.ts`, `exames.controller.spec.ts`, `prontuario.service.spec.ts`, `prontuario.controller.spec.ts`, `planos-alimentares.service.spec.ts`, `pacientes.service.spec.ts`
  - `.agents/rules/02-regras-negocio-seguranca.md` e `AGENTS.md` (trocar `AssinaturaTermo` por `AceiteTermo`)
- **Fora do escopo**: qualquer mudança de comportamento, rota ou payload; migrations antigas (não se editam).

#### Contratos de Dados
- **Migration (só renomes, nada de DROP/CREATE)**: `ALTER TABLE "assinaturas_termos" RENAME TO "aceites_termos"`; `ALTER TYPE "StatusAssinaturaTermo" RENAME TO "StatusAceiteTermo"`; renomear a PK, os índices, as FKs e as CHECK constraints cujo nome contém `assinaturas_termos` para os nomes que o Prisma espera (`aceites_termos_...`).
- Conferir com `npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma` (via shadow DB) que **não sobra diferença** depois da migration.

#### Matriz de Segurança, Multi-Tenancy e Plano
- Sem mudança: `escopoLeituraHistorico`, fluxo público `/consentimentos`, revogação só pelo paciente.

#### Plano de Testes (TDD)
- [ ] Suíte inteira verde sem alterar asserções de comportamento (só nomes).
- [ ] `deve preservar aceites existentes após a migration` (conferência manual no PR: contagem antes/depois no dev).

#### Critérios de Aceite
- [ ] `grep -rnE "AssinaturaTermo|assinaturasTermos|StatusAssinaturaTermo" apps/api/src packages/shared/src .agents AGENTS.md` sem resultados.
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### 0.3c — [Clinica] Criar nova clínica para quem já tem conta

- **Categoria**: Tarefa · **Prioridade**: Média · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: 0.3a.1

#### Contexto e Objetivo
Hoje o `POST /clinica/onboarding` recusa e-mail já cadastrado (`409`): uma nutricionista que trabalha na clínica A não consegue abrir o próprio consultório com a mesma conta. Com identidades globais, o usuário logado pode criar uma clínica nova na tela de seleção de clínica; ele vira `PROPRIETARIO` dela e os vínculos que já tem em outras clínicas não mudam.

#### Escopo Fechado de Arquivos
- **Criar/Editar**:
  - `packages/shared/src/schemas/clinica.schema.ts` (`criarClinicaSchema` = `tipo` + parte `clinica` do `onboardingSchema`, reaproveitada)
  - `apps/api/src/modules/clinica/infra/clinica.routes.ts`, `clinica.controller.ts`, `clinica.service.ts` (`criarClinicaParaUsuario(usuarioId, dados)` reaproveitando `criarClinicaComResponsavel`)
  - `apps/api/src/shared/middlewares/rateLimiter.ts` (limiter próprio da rota)
  - `apps/web/src/services/clinica.ts`, `apps/web/src/pages/SelecionarClinica/SelecionarClinicaPage.tsx` (botão "Criar nova clínica" + formulário; ao criar, seleciona a clínica)
  - Testes: `clinica.service.spec.ts`, `clinica.controller.spec.ts`
- **Fora do escopo**: limite de clínicas por pessoa (A6). A assinatura `GRATUITO` já vem pronta: a F1.2 a cria dentro de `criarClinicaComResponsavel`, que esta task reaproveita.

#### Contratos de Dados
- `POST /api/clinica/nova` com `criarClinicaSchema`. Acessível na **sessão sem clínica** (`authSessaoMiddleware`, igual a `GET /auth/clinicas`).
- Service em `$transaction`: CNPJ único (`garantirCnpjDisponivel`), cria a clínica e o vínculo `PROPRIETARIO` ATIVO do usuário da sessão. Devolve a clínica; o web chama `POST /auth/selecionar-clinica` em seguida.

#### Matriz de Segurança, Multi-Tenancy e Plano
- `usuarioId` sempre da sessão, nunca do body.
- Rate limit próprio (evita criação em massa).

#### Plano de Testes (TDD)
- [ ] `deve criar a clínica com o usuário da sessão como PROPRIETARIO`
- [ ] `deve manter os vínculos do usuário em outras clínicas`
- [ ] `deve retornar 409 com CNPJ já cadastrado`
- [ ] `deve rejeitar payload inválido via Zod` (`422`)
- [ ] `deve exigir autenticação` (`401`)
- [ ] `deve criar a assinatura GRATUITO ao criar nova clínica` (veio da F1.2, que foi entregue antes desta task)

#### Critérios de Aceite
- [ ] Zero `api.*` direto em `.tsx`.
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

## Fase 1 — Fundação do Motor de *Entitlements* (épico SAASN-84, card-mãe SAASN-85)

**Pré-requisitos**: 0.3a.1 e 0.3b mergeados.

```mermaid
flowchart LR
    F11["F1.1 Schema + catálogo"] --> F12["F1.2 Backfill + onboarding"]
    F11 --> F13["F1.3 Motor de cálculo + cache"]
    F13 --> F14["F1.4 featureGuard + assertQuota"]
    F14 --> F15["F1.5 meus-limites + useEntitlements"]
    F15 --> F16["F1.6 Skill aplicar-entitlements"]
```

F1.2 e F1.3 podem correr em paralelo.

---

### F1.1 — [Assinaturas] Criar schema de planos, assinaturas e catálogo inicial

- **Categoria**: Tarefa · **Prioridade**: Alta · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: 0.3a.1, 0.3b

#### Contexto e Objetivo
Criar no banco a estrutura comercial (planos, add-ons, assinatura por clínica, cortesias, faturas) e o motivo de inativação dos vínculos. Nenhuma regra de negócio muda nesta task: só schema, migration e o catálogo inicial inserido pela própria migration.

#### Escopo Fechado de Arquivos
- **Criar/Editar**:
  - `apps/api/prisma/schema.prisma`
  - `apps/api/prisma/migrations/<timestamp>_planos_e_assinaturas/migration.sql`
  - `packages/shared/src/constants/limites.ts` (novo) + export em `packages/shared/src/constants/index.ts`
  - `packages/shared/src/constants/enums.ts` (espelho dos enums novos)
  - `apps/api/src/test/catalogo-limites.spec.ts` (novo)
- **Fora do escopo**: services, rotas, telas; *backfill* (F1.2); `OperadorPlataforma`/`BackofficeAuditLog` (Fase 3).

#### Contratos de Dados
- **Prisma — enums novos**:
  - `StatusAssinatura { GRATUITO ATIVA EM_TOLERANCIA CANCELAMENTO_AGENDADO }` (sem colisão: o termo já é `StatusAceiteTermo` desde a 0.3b)
  - `MotivoInativacao { MANUAL DOWNGRADE_PLANO }`
  - `StatusFatura { ABERTA PAGA VENCIDA CANCELADA }`
- **Prisma — alterações**: `ClinicaUsuario.motivoInativacao MotivoInativacao? @map("motivo_inativacao")` e `inativadoEm DateTime? @map("inativado_em")`.
- **Prisma — modelos novos** (`@@map` em snake_case plural, `criadoEm`/`atualizadoEm` no padrão do schema):
  - `Plano` (`id`, `codigo @unique`, `nome`, `descricao`, `precoCentavos Int`, `ordemExibicao Int`, `destaqueAncora Boolean @default(false)`, `cotasJson Json`, `recursosJson Json`, `ativo Boolean @default(true)`)
  - `Adicional` (`id`, `codigo @unique`, `nome`, `descricao`, `precoCentavos Int`, `multiplicavel Boolean @default(false)`, `efeitoJson Json`, `ativo Boolean @default(true)`)
  - `AssinaturaClinica` (`id`, `clinicaId @unique` FK `Restrict`, `planoId` FK, `precoContratadoCentavos Int`, `status StatusAssinatura @default(GRATUITO)`, `diaVencimento Int?`, `inicioCicloAtual DateTime?`, `fimCicloAtual DateTime?`, `toleranciaAte DateTime?`, `gatewayProvedor String?`, `gatewayClienteId String?`, `gatewayAssinaturaId String?`)
  - `AssinaturaAdicional` (`id`, `assinaturaId` FK `Cascade`, `adicionalId` FK `Restrict`, `quantidade Int @default(1)`, `precoUnitarioContratadoCentavos Int`, `removerNoFimDoCiclo Boolean @default(false)`, `@@unique([assinaturaId, adicionalId])`)
  - `CortesiaClinica` (`id`, `clinicaId` FK, `cotasJson Json?`, `recursosJson Json?`, `motivo String`, `validoAte DateTime?` — nulo = indeterminada, `criadoPorOperadorId String?` — sem FK por enquanto, `OperadorPlataforma` chega na Fase 3; `@@index([clinicaId])`)
  - `Fatura` (`id`, `clinicaId` FK, `assinaturaId` FK, `competencia String` (`AAAA-MM`), `valorTotalCentavos Int`, `status StatusFatura`, `vencimento DateTime`, `pagaEm DateTime?`, `gatewayFaturaId String?`, `@@index([clinicaId])`)
  - `FaturaItem` (`id`, `faturaId` FK `Cascade`, `descricao String`, `quantidade Int`, `valorUnitarioCentavos Int`, `valorTotalCentavos Int`, `proRata Boolean @default(false)`)
- **Catálogo inicial (INSERT na migration, `ON CONFLICT (codigo) DO NOTHING`)** — valores da seção 1.2 do plano:
  - `GRATUITO`: R$ 0, `ativo = true`, cotas 1 / 1 / 2 / 1 / 10, `relatorios_completos = false`.
  - `PLUS`: 3990 centavos, `ativo = true`, cotas 1 / 1 / `null` / `null` / `null`, `relatorios_completos = true`.
  - `PRO`: 10990 centavos, `ativo = true`, `destaqueAncora = true`, cotas 5 / 3 / `null` / `null` / `null`, todas as features `true`.
  - Add-ons, todos com `ativo = false` e preço provisório 0 até a A2: `PACOTE_PROFISSIONAIS` (multiplicável, `+5` em `max_profissionais_clinicos`), `PACOTE_SECRETARIAS` (multiplicável, `+5` em `max_secretarias`), `TEMPLATES_ILIMITADOS`, `QUESTIONARIOS_ILIMITADOS`, `ALIMENTOS_ILIMITADOS` (cota → `null`), `RELATORIOS_COMPLETOS` (feature → `true`).
- **`@nutricao/shared` — `constants/limites.ts`**:
  - `CHAVES_COTA = { MAX_PROFISSIONAIS_CLINICOS: "max_profissionais_clinicos", MAX_SECRETARIAS: "max_secretarias", MAX_TEMPLATES_PLANO: "max_templates_plano", MAX_QUESTIONARIOS: "max_questionarios", MAX_ALIMENTOS_CUSTOM: "max_alimentos_custom" } as const`
  - `CHAVES_RECURSO = { RELATORIOS_COMPLETOS: "relatorios_completos" } as const` (módulos futuros entram com o próprio épico)
  - `COTAS_GRATUITAS` (1, 1, 2, 1, 10) e tipos `ChaveCota`, `ChaveRecurso`, `LimitesClinica = { status; planoCodigo; cotas: Record<ChaveCota, number | null>; recursos: Record<ChaveRecurso, boolean>; toleranciaAte: string | null }`.
  - Schemas Zod dos JSONs: `cotasJsonSchema`, `recursosJsonSchema`, `efeitoAdicionalSchema`.

#### Matriz de Segurança, Multi-Tenancy e Plano
- Sem rota nova. Toda tabela nova com `clinicaId` tem índice por `clinicaId`.
- FKs de histórico com `onDelete: Restrict` (assinatura e fatura nunca somem com a clínica).

#### Plano de Testes (TDD)
Arquivo: `apps/api/src/test/catalogo-limites.spec.ts`
- [ ] `deve declarar uma cota gratuita para cada chave de CHAVES_COTA`
- [ ] `deve aceitar no cotasJsonSchema os valores dos planos GRATUITO, PLUS e PRO da migration` (fixture único reaproveitado)
- [ ] `deve recusar no efeitoAdicionalSchema chave de cota desconhecida`
- [ ] `deve aceitar null como cota ilimitada`

#### Critérios de Aceite
- [ ] `npx prisma validate` ok; migration aplica do zero e sobre a develop.
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

#### Entregue além do card (revisão do PR #43) e herança para as próximas tasks
- `excluirUsuario` grava `motivoInativacao = MANUAL` + `inativadoEm`; a reativação em `criarUsuario` limpa os dois. A migration preenche os vínculos INATIVOS antigos com `MANUAL` e o CHECK `clinica_usuario_inativacao_chk` exige motivo e data juntos com INATIVO e nulos com ATIVO. **Todo caminho novo que inativa ou reativa vínculo (F3.3, F3.8, F4.3) tem de gravar/limpar os dois campos**, senão o banco recusa.
- A reativação automática (`reativarVinculosDeDowngrade`, F4.3) só pode reativar vínculos com `DOWNGRADE_PLANO`; `MANUAL` nunca volta sozinho.
- `Fatura` usa FK composta `(assinaturaId, clinicaId)`: a fatura só aponta para assinatura da mesma clínica. `gatewayAssinaturaId` e `gatewayFaturaId` são únicos (idempotência dos webhooks, F4.1).
- CHECK `assinaturas_clinicas_tolerancia_chk`: `EM_TOLERANCIA` exige `toleranciaAte`.
- Fica para os services (o banco não consegue checar entre tabelas): adicional com `multiplicavel = false` só com `quantidade = 1` (F3.4 e F4.4); o motor (F1.3) faz `parse` dos JSONs com os schemas da F1.1 antes de usar.
- Sem `@@unique([assinaturaId, competencia])` em `Fatura` de propósito: a troca de plano no meio do ciclo pode gerar mais de uma cobrança na mesma competência. Decidir na F4.2.
- A FK composta de `Fatura` usa `onUpdate: Restrict`: mudar o `clinicaId` de uma assinatura não arrasta as faturas para outra clínica.
- **Decidido na F1.3 (SAASN-207) — `status` × `planoId`**: o banco aceita `status = GRATUITO` com o plano PRO (e o inverso), porque não consegue checar entre tabelas. O motor segue o contrato da F1.3: `status = GRATUITO` usa o plano GRATUITO do catálogo (falha fechada); os demais status usam o plano contratado. A coerência é garantida por `trocarAssinatura` (F3.4b, SAASN-247), com teste: ao voltar para o Gratuito, `planoId` e `status` são gravados juntos.
- **Fase 2 — reativação manual de vínculo `DOWNGRADE_PLANO`**: recadastrar um usuário reativa o vínculo qualquer que seja o motivo e limpa o motivo. É legítimo (o proprietário escolhe quem volta), mas a reativação ocupa assento e precisa do `assertQuota` (regra 05). Também não há como trocar `DOWNGRADE_PLANO` por `MANUAL` (excluir um vínculo já INATIVO responde 404); avaliar na F3.8/F4.3 se o proprietário pode "dispensar" quem saiu por rebaixamento.
- **Chave nova de recurso ou cota (F1.6 e cada épico de módulo)**: recurso ausente no `recursosJson` vale `false`, então registrar uma chave em `CHAVES_RECURSO` não invalida os planos já gravados; cota nova exige `UPDATE` do `cotasJson` de todos os planos na mesma migration. O spec do catálogo valida o catálogo da migration inicial; cada migration que mudar o catálogo traz o próprio teste.

---

### F1.2 — [Assinaturas] Assinatura GRATUITO no backfill, no onboarding e na criação de clínica

- **Categoria**: Tarefa · **Prioridade**: Alta · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: F1.1, 0.3c

#### Contexto e Objetivo
Toda clínica passa a ter exatamente uma `AssinaturaClinica`. As existentes (só no dev) recebem por migration de dados; as novas, no onboarding e na "criar nova clínica" (0.3c), na mesma transação que cria a clínica.

#### Escopo Fechado de Arquivos
- **Criar/Editar**:
  - `apps/api/prisma/migrations/<timestamp>_backfill_assinatura/migration.sql`
  - `apps/api/src/modules/clinica/infra/clinica.service.ts` (`criarClinicaComResponsavel`)
  - `apps/api/src/modules/assinaturas/infra/assinaturas.service.ts` (novo: só `criarAssinaturaPadrao(tx, clinicaId)`)
  - `apps/api/prisma/seed.ts`
  - Testes: `clinica.service.spec.ts`, `assinaturas.service.spec.ts`
- **Fora do escopo**: cálculo de entitlements (F1.3).

#### Contratos de Dados
- **Backfill (SQL)**: `INSERT INTO assinaturas_clinicas` para cada clínica sem assinatura: plano `GRATUITO`, `status = 'GRATUITO'`, `preco_contratado_centavos = 0`.
- `criarClinicaComResponsavel` chama `criarAssinaturaPadrao(tx, clinica.id)` dentro do mesmo `$transaction` (vale para o onboarding e para a 0.3c, que reaproveitam a função).

#### Plano de Testes (TDD)
- [ ] `deve criar a assinatura GRATUITO no onboarding`
- [ ] `deve criar a assinatura GRATUITO ao criar nova clínica` → movido para a 0.3c (a rota ainda não existe; a F1.2 foi entregue antes)
- [ ] `deve desfazer clínica e vínculo se a criação da assinatura falhar` (transação única)
- [ ] `criarAssinaturaPadrao deve falhar com erro claro se o plano GRATUITO não existir`

#### Critérios de Aceite
- [ ] Conferência no PR (dev): `SELECT count(*) FROM clinicas c LEFT JOIN assinaturas_clinicas a ON a.clinica_id = c.id WHERE a.id IS NULL` = 0.
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### F1.3 — [Assinaturas] Motor de cálculo de entitlements com cache Redis

- **Categoria**: Tarefa · **Prioridade**: Alta · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: F1.1

#### Contexto e Objetivo
Resolver, para uma clínica, o objeto efetivo `LimitesClinica` (plano + add-ons + cortesias). É o único lugar do sistema que olha para o plano; o resto do código só consulta chaves de cota e feature.

#### Escopo Fechado de Arquivos
- **Criar**:
  - `apps/api/src/modules/assinaturas/domain/calcular-entitlements.ts` (função **pura**, sem Prisma) + spec
  - `apps/api/src/modules/assinaturas/infra/entitlements.service.ts` (`obterEntitlements(clinicaId)`, `invalidarEntitlements(clinicaId)`) + spec
- **Fora do escopo**: middlewares (F1.4), rotas (F1.5), mudanças de status (Fase 4).

#### Contratos de Dados
- `calcularEntitlements({ plano, planoGratuito, status, adicionais, cortesias, agora }): LimitesClinica`
  1. Base: `status === GRATUITO` → plano `GRATUITO` + add-ons ativos (add-on vale em **qualquer** plano, inclusive o Gratuito); `ATIVA`, `EM_TOLERANCIA`, `CANCELAMENTO_AGENDADO` → plano contratado + add-ons (inclusive os com `removerNoFimDoCiclo`, que valem até o fim do ciclo).
  2. Add-ons: cota numérica **soma** `efeito × quantidade`; efeito `null` torna a cota ilimitada; `null` + número = `null`. Feature `true` liga.
  3. Cortesias com `validoAte` nulo ou futuro: por chave, vale o **maior** entre o plano e a mais recente (revisto na SAASN-248; antes, substituía).
  4. Chave ausente em tudo → valor de `COTAS_GRATUITAS` / `false` (falha fechada).
- `obterEntitlements(clinicaId)`: lê `entitlements:${clinicaId}` no Redis; no *miss*, consulta assinatura + plano + add-ons + cortesias **filtrando por `clinicaId`**, valida os JSONs com os schemas da F1.1, calcula e grava com TTL = `min(300s, segundos até o validoAte mais próximo)`. Sem Redis (testes/dev), calcula sempre.
- Clínica sem assinatura: loga aviso e responde como `GRATUITO`.
- `invalidarEntitlements(clinicaId)`: obrigatório em toda escrita em assinatura, add-on ou cortesia.

#### Matriz de Segurança, Multi-Tenancy e Plano
- Chave de cache sempre com `clinicaId` da sessão, nunca do payload.
- JSON inválido no banco não derruba a requisição: loga e cai no gratuito.

#### Plano de Testes (TDD)
- [ ] `deve aplicar add-ons também no status GRATUITO`
- [ ] `deve somar pacotes multiplicáveis (quantidade 2 de +5 → 1 + 10)`
- [ ] `deve tornar a cota ilimitada quando um add-on define null`
- [ ] `deve aplicar cortesia vigente que aumenta o valor do plano` (revisto na SAASN-248)
- [ ] `deve tratar cortesia com validoAte nulo como indeterminada`
- [ ] `deve ignorar cortesia com validoAte no passado`
- [ ] `deve manter os benefícios em EM_TOLERANCIA e CANCELAMENTO_AGENDADO`
- [ ] `deve cair nas cotas gratuitas quando uma chave não existir em lugar nenhum`
- [ ] `obterEntitlements deve usar o cache quando existir e consultar o banco só no miss`
- [ ] `obterEntitlements deve filtrar assinatura e cortesias por clinicaId`

#### Critérios de Aceite
- [ ] Nenhum `if (plano.codigo === ...)` fora de `calcular-entitlements.ts`.
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### F1.4 — [Assinaturas] Middleware featureGuard e assertQuota com contadores de uso

- **Categoria**: Tarefa · **Prioridade**: Alta · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: F1.3

#### Contexto e Objetivo
Entregar as duas travas que a Fase 2 aplica nos módulos: `featureGuard` nas rotas e `assertQuota` nos services, ambas respondendo `402` com código estável. Os contadores de uso ficam num lugar só, reaproveitados pela trava e pela tela de limites (F1.5).

#### Escopo Fechado de Arquivos
- **Criar**:
  - `apps/api/src/shared/middlewares/featureGuard.ts` + spec
  - `apps/api/src/modules/assinaturas/infra/contadores-uso.ts` (`contarUso(tx, clinicaId, chave)`)
  - `apps/api/src/modules/assinaturas/infra/assert-quota.ts` (`assertQuota(tx, clinicaId, chave, incremento = 1)`) + spec
- **Editar**: `packages/shared/src/constants/erros.ts` (`FEATURE_LOCKED`, `QUOTA_EXCEEDED`)
- **Fora do escopo**: aplicar as travas nos módulos (Fase 2).

#### Contratos de Dados
- `contarUso` (sempre filtrando por `clinicaId`):
  - `max_profissionais_clinicos`: `clinicaUsuario.count({ clinicaId, status: ATIVO, perfil: { in: [PROPRIETARIO, ADMIN, NUTRICIONISTA] } })`
  - `max_secretarias`: `clinicaUsuario.count({ clinicaId, status: ATIVO, perfil: SECRETARIA })`
  - `max_templates_plano`: `planoAlimentar.count({ clinicaId, isTemplate: true })`
  - `max_questionarios`: `questionario.count({ clinicaId, ativo: true })`
  - `max_alimentos_custom`: `alimento.count({ clinicaId, OR: [{ ativo: true }, { planosAlimentos: { some: {} } }] })` (o oculto em uso continua contando, SAASN-240; a vaga presa em plano de paciente inativo é liberada por `POST /alimentos/:id/liberar-vaga`, SAASN-241)
- `assertQuota`: `travarClinica(tx, clinicaId)` (desde o SAASN-219, a trava fica no `comTravaDaClinica` e o `assertQuota` só aceita o `TransacaoTravada`) → limite lido pelo `tx`, depois da trava e sem cache (`lerEntitlementsNaTransacao`; decisão do PR #48: o cache fica só para o `featureGuard` e a F1.5); `null` passa; `contarUso + incremento > limite` → `AppError(msg, 402, "QUOTA_EXCEEDED")`.
- `featureGuard(chave)`: depois do `authMiddleware`; feature desligada → `402` com `codigo: "FEATURE_LOCKED"`.

#### Matriz de Segurança, Multi-Tenancy e Plano
- `clinicaId` sempre da sessão/parâmetro do service, nunca do body.
- A trava da clínica antes da contagem (hoje no `comTravaDaClinica`, SAASN-219) evita que duas criações simultâneas passem juntas.

#### Plano de Testes (TDD)
- [ ] `featureGuard deve chamar next quando a feature estiver ligada`
- [ ] `featureGuard deve responder 402 FEATURE_LOCKED quando desligada`
- [ ] `assertQuota deve passar abaixo do limite e quando o limite for null`
- [ ] `assertQuota deve lançar 402 QUOTA_EXCEEDED ao atingir o limite`
- [ ] `assertQuota deve considerar o incremento (troca de perfil conta +1 no destino)`
- [ ] `assertQuota deve travar a clínica antes de contar`
- [ ] `contarUso deve contar o PROPRIETARIO como profissional clínico`

#### Critérios de Aceite
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### F1.5 — [Assinaturas] Endpoint meus-limites e hook useEntitlements

- **Categoria**: Tarefa · **Prioridade**: Alta · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: F1.4

#### Contexto e Objetivo
Expor ao front os limites e o uso atual da clínica, para a interface desabilitar botões e mostrar "2 de 2 templates" antes de o usuário bater no `402`.

#### Escopo Fechado de Arquivos
- **Criar**: `apps/api/src/modules/assinaturas/infra/assinaturas.routes.ts`, `assinaturas.controller.ts`, `apps/web/src/services/assinaturas.ts`, `apps/web/src/hooks/useEntitlements.ts` + spec
- **Editar**: `apps/api/src/routes/index.ts` (montar `/assinaturas`), `packages/shared/src/types/index.ts` (tipo `MeusLimites`), `assinaturas.service.ts` (`obterMeusLimites(clinicaId)`)
- **Fora do escopo**: vitrine (Fase 2); modal de `402` (F2.4).

#### Contratos de Dados
- `GET /api/assinaturas/meus-limites` → `{ status, plano: { codigo, nome }, toleranciaAte, quotas: { [chave]: { limite: number | null, uso: number } }, features: { [chave]: boolean } }`.
- `useEntitlements()`: `useQuery(["assinaturas", "meus-limites"])` com `staleTime` de 60s; expõe `podeCriar(chave)`, `temFeature(chave)`, `limite(chave)`, `uso(chave)`. A chave entra no descarte de dados ao trocar de clínica (`descartarDadosDaClinica`).

#### Matriz de Segurança, Multi-Tenancy e Plano
- `authMiddleware`; **todos os perfis** leem (a SECRETARIA precisa saber se pode cadastrar outra secretária). Sem dado financeiro. Rotas financeiras (Fase 2/4) usam `roleGuard('PROPRIETARIO')`.
- Status de cobrança só para o PROPRIETARIO (decisões dos PRs #51 e #70, mesmo critério do `proprietarioGuard`: também no modo AUTONOMO): para os demais perfis, `EM_TOLERANCIA` e `CANCELAMENTO_AGENDADO` saem como `ATIVA` e `toleranciaAte` como `null`.
- Não é rota clínica: não entra em `clinical-authorization.spec.ts`.

#### Plano de Testes (TDD)
- [ ] `deve retornar limites e uso da clínica da sessão` (`200`)
- [ ] `deve exigir autenticação` (`401`)
- [ ] `não deve vazar dados de outra clínica`
- [ ] `não deve conter campos de preço ou gateway na resposta`
- [ ] Web: `podeCriar deve ser false quando uso >= limite e true quando limite for null`

#### Critérios de Aceite
- [ ] Zero `api.get` direto em `.tsx`.
- [ ] `npm run lint`, `npm test`, `npm run build` com 0 erros.

---

### F1.6 — [Agents] Criar a skill aplicar-entitlements

- **Categoria**: Tarefa · **Prioridade**: Média · **Responsáveis**: Jeffson e/ou Kevin
- **Depende de**: F1.5

#### Contexto e Objetivo
A Fase 2 aplica `assertQuota`/`featureGuard` em 4 módulos. Esta skill transforma o roteiro em passo a passo para os agentes, escrito a partir do código real da Fase 1.

#### Escopo Fechado de Arquivos
- **Criar**: `.agents/skills/aplicar-entitlements/SKILL.md` e cópia idêntica em `.claude/skills/aplicar-entitlements/SKILL.md`
- **Editar**: `AGENTS.md` (lista de skills), `.agents/skills/criar-modulo-api/SKILL.md` e `.agents/skills/especificar-task/SKILL.md` (apontar para a skill nova) + espelhos em `.claude/skills/`

#### Conteúdo Mínimo da Skill
- Quando usar `featureGuard` (rota inteira) × `assertQuota` (criação no service) × filtro sem erro (ex.: relatórios de 30 dias).
- Onde chamar `assertQuota` (dentro do `comTravaDaClinica`, antes da escrita, gravando pelo mesmo `tx`) e quais transições consomem cota (criar, reativar, trocar categoria de perfil).
- Como registrar uma chave nova (`CHAVES_COTA`/`CHAVES_RECURSO`, `contarUso`, catálogo via migration).
- Testes obrigatórios (`402 QUOTA_EXCEEDED`, `402 FEATURE_LOCKED`, limite `null`, corrida).
- Front: `useEntitlements().podeCriar` antes do clique e o modal global do `402`.
- O que **não** fazer: checar nome de plano, contar fora da transação, bloquear leitura/uso de itens já criados acima da cota.

#### Critérios de Aceite
- [ ] `diff -rq .agents/skills .claude/skills` sem diferenças.

---

## Fase 2 — Travas nos Módulos e Vitrine (SAASN-87)

Contrato resumido. F2.1 a F2.6 já viraram cards (SAASN-220 a 224, 236 e 237) com o contrato completo na descrição; o card prevalece sobre a linha abaixo.

| Task | Entrega | Pontos de atenção | Depende de |
| :--- | :--- | :--- | :--- |
| **F2.1** [Usuarios] Aplicar cota de assentos — ✅ SAASN-220, PR #54 | `assertQuota` em `criarUsuario` (criação e reativação `INATIVO → ATIVO`) e em `editarUsuario` quando o perfil muda de categoria (`SECRETARIA ↔ ADMIN/NUTRICIONISTA`). `ADMIN ↔ NUTRICIONISTA` não consome assento novo. | Testes de `402` em cada transição; troca na mesma categoria sem `402` | F1.4 |
| **F2.2** [Planos/Questionarios/Alimentos] Aplicar cotas de criação — ✅ SAASN-221 (PR #56) e SAASN-222 (PR #59) | `assertQuota` em `criarPlanoAlimentar` só quando `isTemplate`, em `criarQuestionario` e `criarQuestionarioDefault` (nova versão por clonagem **não** consome cota) e em `criarAlimento`. O questionário padrão do onboarding ocupa a cota (Gratuito = 2, decisão do PR #49). A mutação estrutural de um questionário **excluído** com avaliações cria um clone ativo sem desativar nada: passa por `assertQuota` (SAASN-222). | Itens já existentes acima da cota continuam utilizáveis | F1.4 |
| **F2.3** [Relatorios] Histórico de 30 dias sem `relatorios_completos` — SAASN-223 | `dataInicio` limitada a hoje − 30 dias (sem erro, com `periodoLimitado: true` e `dataInicioEfetiva`), lendo `obterEntitlements`. **Sem `featureGuard`** (decisão de 2026-12-17): a impressão é `window.print()` no web e não há rota de exportação; o botão Imprimir é travado pela F2.4. | A rota nunca responde `402` | F1.4 |
| **F2.4** [Web] Modal global de upgrade no `402` — SAASN-224 | Interceptor do `services/api.ts` abre o modal (store dedicada) em `QUOTA_EXCEEDED`/`FEATURE_LOCKED`; botões de criação usam `podeCriar`. | Não engolir o erro: a tela de origem recebe a rejeição | F1.5 |
| **F2.5** [Assinaturas] Catálogo e "Minha Assinatura" na API — SAASN-236, PR #70 | `GET /api/assinaturas/catalogo` (planos ativos e todos os add-ons, os inativos com `disponivel: false` e sem preço; todos os perfis) e `GET /api/assinaturas/minha-assinatura` (plano, add-ons, preços contratados, próximo vencimento; `proprietarioGuard`). | Preços contratados vêm da assinatura (*grandfathering*) | F1.5 |
| **F2.6** [Web] Aba "Meu Plano & Assinatura" — SAASN-237 | Aba em `ConfigPage.tsx` só para o perfil `PROPRIETARIO` (também no modo AUTONOMO): plano atual, uso das cotas, comparação Gratuito/Plus/Pro, construtor de add-ons (desativados exibidos como "em breve"), *Teto Inteligente*; "Contratar" abre o WhatsApp comercial. | Cálculo do *Teto Inteligente* como função pura testada | F2.5 |

---

## Fase 3 — Painel do Operador da Plataforma (`/backoffice`)

O operador não anonimiza fichas de paciente: o pedido de eliminação do titular é atendido pela própria clínica (SAASN-195, regra 02 §4.1.6).

| Task | Entrega | Pontos de atenção | Depende de |
| :--- | :--- | :--- | :--- |
| **F3.1** [Backoffice] Schema e bootstrap do operador — SAASN-238 | Modelos `OperadorPlataforma` e `BackofficeAuditLog` (`operadorId`); FK de `CortesiaClinica.criadoPorOperadorId`; script CLI para criar operadores (senha digitada no terminal, nunca em arquivo ou seed). `JWT_BACKOFFICE_SECRET` no `env.ts`. | Vários operadores, mesmos poderes; variável no Railway (Talles) | Fase 1 |
| **F3.2** [Backoffice] Autenticação isolada — SAASN-239 | `POST /api/backoffice/auth/login` com rate limit; `operadorMiddleware` exigindo `aud: "backoffice"`; token de `Usuario` recusado. Helper `registrarAuditoria(tx, ...)`. | Token de clínica → `401` no backoffice e vice-versa | F3.1 |
| **F3.3** [Backoffice] Clínicas e usuários | Listagem/detalhe com **só contadores agregados**; suspender/reativar clínica (`Clinica.ativa`) e vínculo (`status` + `motivoInativacao = MANUAL`, nunca o proprietário); **transferência de propriedade** reaproveitando o service da 0.3a.3. Toda mutação audita na mesma transação. | Teste de não-vazamento de dado clínico | F3.2 |
| **F3.4** [Backoffice] Assinaturas, catálogo e cortesias | Trocar plano e add-ons de uma clínica manualmente; CRUD de cortesias (`validoAte` com data ou indeterminada); editar catálogo de planos, add-ons e **pacotes de assento**. Toda escrita em assinatura, adicional ou cortesia roda em `comTravaDaClinica` (serializa com o `assertQuota` das criações em andamento; revisão do PR #49). **Obrigatório** desde o SAASN-219: com `FOR NO KEY UPDATE`, uma escrita sem a trava não espera mais um `assertQuota` em andamento e chama `invalidarEntitlements` depois do commit. A "Minha Assinatura" da F2.5 mostra o que está gravado, então a escrita precisa ser coerente (revisão do PR #70): o rebaixamento para `GRATUITO` aponta o `planoId` para o plano GRATUITO, grava `precoContratadoCentavos = 0` e zera `diaVencimento`, `inicioCicloAtual` e `fimCicloAtual`; adicional com `multiplicavel = false` só com `quantidade = 1` (o total mensal cobra `quantidade × preço`). | *Grandfathering* testado | F3.2 |
| **F3.5** [Backoffice] Dashboard de métricas | MRR, clínicas por plano e status, crescimento mensal, uso do provedor de e-mail. | Só agregados | F3.4 |
| **F3.6** [Web] Login e layout do `/backoffice` | `React.lazy`, `backofficeAuthStore`, cliente HTTP próprio. | O bundle das clínicas não importa nada do backoffice | F3.2 |
| **F3.7** [Web] Telas do backoffice | Clínicas, catálogo, cortesias, dashboard. | Funções em `services/backoffice.ts` | F3.3–F3.6 |
| **F3.8** [Assinaturas] Período de adaptação de 60 dias | Ao reduzir limite de plano ou ao vencer/remover cortesia, clínicas acima da cota ganham 60 dias: e-mail ao proprietário no início e a 30, 7 e 1 dia; criação acima da cota bloqueada; job diário aplica `aplicarDowngradeSuave(clinicaId)` no fim (só assentos, do mais recente para o mais antigo, nunca o proprietário, `motivoInativacao = DOWNGRADE_PLANO`). | Job idempotente; trava por clínica; invalida o cache; prazo e avisos registrados por clínica | F3.4 |

---

## Fase 4 — Gateway, Faturamento, Job de Vencimentos e Analytics (SAASN-86)

| Task | Entrega | Pontos de atenção | Depende de |
| :--- | :--- | :--- | :--- |
| **F4.0** [Spike] Asaas ou Stripe — **SAASN-198** | Taxas (cartão, Pix, boleto), fatura consolidada, *pro-rata*, add-on por quantidade com desconto por volume (A1), webhooks, sandbox, NFS-e, trial. | Talles; desbloqueia o SAASN-154 | — |
| **F4.1** [Assinaturas] Porta `PaymentProvider` e adaptador | Interface (`criarCliente`, `criarCobranca`, `cancelarCobranca`) + adaptador + `POST /api/webhooks/pagamentos` com assinatura verificada e idempotência por id do evento. | Segredos só em variável de ambiente (Talles) | F4.0 |
| **F4.2** [Assinaturas] Fatura consolidada e pro-rata | Fatura mensal (`Fatura` + `FaturaItem`), *pro-rata* ao adicionar add-on, `removerNoFimDoCiclo` no fechamento do ciclo, remoção automática de add-on redundante na troca de plano. Cálculos puros e testados. | Valores em centavos inteiros | F4.1 |
| **F4.3** [Assinaturas] Job diário de vencimentos | `ATIVA → EM_TOLERANCIA (3 dias) → GRATUITO` e `CANCELAMENTO_AGENDADO → GRATUITO` usando o `aplicarDowngradeSuave` da F3.8 (sem prazo extra); `reativarVinculosDeDowngrade` ao regularizar. Banner de tolerância para o proprietário. | Job idempotente; trava por clínica; invalida o cache | F4.2, F3.8 |
| **F4.4** [Web] Checkout e faturas | Contratação real substituindo o WhatsApp; ativa os add-ons (`ativo = true`, com preços da A2); histórico de faturas para o proprietário. | Nenhum dado de cartão passa pela nossa API | F4.2 |
| **F4.5** [Web] Microsoft Clarity em modo *Strict* | Só após consentimento; mascarar todo texto; não rodar em telas de prontuário. | LGPD | — |
| **F4.6** Novos add-ons | SAASN-36 (logo/identidade), SAASN-163 (envio de medidas), chatbot: cada um vira épico com sua chave de feature (incluída no Pro, vendida como add-on no Gratuito e no Plus). | Especificar quando chegar a vez | F4.2 |

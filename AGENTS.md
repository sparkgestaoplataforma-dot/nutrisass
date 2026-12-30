# NutriSaaS — Diretrizes Oficiais de Arquitetura, Regras de Negócio e TDD

Este documento é a **fonte única da verdade (Single Source of Truth)** para desenvolvedores e agentes de IA (**Gemini / Antigravity** e **Claude Code**) que trabalham no monorepo **NutriSaaS**.

---

## 1. Visão do Produto e Princípios de UX
O **NutriSaaS** é uma plataforma SaaS para nutricionistas e clínicas de nutrição, projetada para substituir sistemas legados complexos (como o WebDiet) com **máxima agilidade clínica e baixíssima carga cognitiva**:
- **Simplicidade para todas as idades**: Interfaces limpas, tipografia legível, botões com rótulos claros e automação de cálculos (um atendimento completo deve exigir poucos cliques).
- **Precisão Científica**: Fórmulas nutricionais e antropométricas seguem referências consagradas (Mifflin-St Jeor, Harris-Benedict, FAO/OMS, Cunningham, Tinsley, Pollock 3 e 7 dobras, Equação de Siri, IMC OMS Adulto vs. Lipschitz Idoso $\ge 60$ anos, RCQ, RCE e Tabela TACO).

---

## 2. Arquitetura do Monorepo (Clean Architecture Pragmática)

O projeto utiliza **Turborepo** com 3 pacotes principais:

```text
nutrisass/
├── packages/shared/       # (@nutricao/shared) Contratos Zod, tipos DTO, Enums e Constantes
├── apps/api/              # (@nutricao/api) Backend Node.js + Express + Prisma + Socket.IO + Redis
└── apps/web/              # (@nutricao/web) Frontend React 19 + TypeScript + Vite + TanStack Query + SCSS Modules
```

### 2.1. Regras de Camadas no Backend (`apps/api`)
Cada módulo em `apps/api/src/modules/<modulo>/` deve respeitar estritamente a separação de responsabilidades:
1. **`routes.ts` (Roteamento e Middlewares)**:
   - Define os endpoints Express, aplica autenticação (`authMiddleware`), guarda clínica (`clinicalGuard` quando aplicável) e validação de schema Zod (`validate(...)`).
2. **`controller.ts` (Camada HTTP / Adaptação)**:
   - **PROIBIDO importar `prisma` dentro de `*.controller.ts`**.
   - O Controller apenas extrai dados do `Request` (`getClinicaId(req)`, `getUsuarioId(req)`, `req.params`, `req.query`, `req.body`), chama o `Service` (ou `UseCase`) correspondente e formata o `Response` (`res.status(...).json({ success: true, data })`).
3. **`service.ts` / `usecase.ts` (Camada de Aplicação e Negócio)**:
   - Contém toda a lógica de negócio, validações de domínio, cálculos e chamadas ao `prisma` / `redis`.
   - Recebe tipos puros (ex.: `clinicaId: string`, `dto: CreateMedidaInput`) — **nunca** objetos `req` ou `res` do Express.
4. **Padrão de Imports no Backend**:
   - Utilize sempre o path alias `@/` (ex.: `import { prisma } from '@/shared/providers/prisma'` e `import { AppError } from '@/shared/middlewares/errorHandler'`). Não utilize caminhos relativos profundos (`../../../`).

### 2.2. Regras de Camadas no Frontend (`apps/web`)
1. **`src/services/<modulo>.ts` (Camada de Acesso a Dados)**:
   - **PROIBIDO chamar `api.get`, `api.post`, `api.put` ou `api.delete` diretamente dentro de componentes React (`.tsx`)**.
   - Toda comunicação HTTP deve residir em `apps/web/src/services/<modulo>.ts` com funções tipadas retornando tipos de `@nutricao/shared` ou interfaces explícitas.
2. **`src/utils/nutricaoCalculos.ts` (Motor Clínico Puro)**:
   - Funções puras de cálculo nutricional e antropométrico, 100% cobertas por testes unitários (`nutricaoCalculos.spec.ts`), sem dependência de React ou DOM.
3. **Componentes e Páginas (`src/pages/` e `src/components/`)**:
   - Utilizam **TanStack Query (`useQuery` / `useMutation`)** consumindo `src/services/*`.
   - Estilização via **SCSS Modules (`*.module.scss`)** usando as variáveis e mixins globais (`src/styles/variables.scss` e `src/styles/mixins.scss`).

---

## 3. Regras de Negócio e Segurança Inegociáveis

1. **Identidades Globais e Vínculos por Clínica**:
   - `Usuario` e `Paciente` são **identidades globais**: não possuem `clinicaId` nem `perfil`.
   - A participação em cada clínica é representada por `ClinicaUsuario` (com `perfil` e `status` ATIVO/INATIVO) e `ClinicaPaciente` (com a **ficha cadastral daquela clínica**, o `convenioId` e `status`). CPF, sexo e data de nascimento são dados globais de `Paciente` e não são alterados por operações cadastrais comuns de uma clínica (ver regra 02).
   - **Perfil e tipo da clínica vêm sempre do vínculo ativo**, resolvidos pelo `authMiddleware` a cada requisição. Nunca confie em `clinicaId`, `perfil`, `usuarioId` ou permissões enviados pelo cliente.
   - **Seleção de clínica**: o login abre uma sessão sem clínica; a clínica ativa é escolhida em `POST /auth/selecionar-clinica` (vínculo validado no servidor) e abandonada em `POST /auth/sair-clinica`, sem encerrar a autenticação. Sem clínica selecionada, as rotas de dados respondem `403 CLINICA_NAO_SELECIONADA` (ver `.agents/rules/02-regras-negocio-seguranca.md`).
   - Use os helpers de `apps/api/src/modules/vinculos/infra/vinculos.service.ts` (`buscarVinculoUsuarioAtivo`, `garantirProfissionalVinculado`, `garantirPacienteVinculado`) em vez de reimplementar a checagem em cada módulo.
2. **Isolamento Multi-Tenant Obrigatório (`clinicaId` e FKs do Payload)**:
   - Todo registro histórico (`Agendamento`, `Avaliacao`, `PlanoAlimentar`, `EvolucaoClinica`, `Medida`, `SolicitacaoExame`) possui `clinicaId` próprio — a clínica em que foi criado — e referencia o paciente global por `pacienteId`.
   - Toda criação grava o `clinicaId` do contexto autenticado (`getClinicaId(req)`).
   - Toda atualização ou exclusão filtra pelo **`clinicaId` do próprio registro** (`where: { id, clinicaId }`): a clínica de origem é sempre a proprietária.
   - Toda **leitura** de histórico usa `escopoLeituraHistorico(pacienteId, clinicaId)` (ou `escopoLeituraRegistro` na leitura por id): sem autorização, `where: { pacienteId, clinicaId }`; com **aceite vigente do termo de compartilhamento solicitado pela clínica da sessão** (`AceiteTermo` ACEITO e não revogado, `clinicaSolicitanteId` = clínica da sessão) e vínculo ATIVO, `where: { pacienteId }` (todo o histórico, de qualquer clínica de origem) — **somente leitura**. O consentimento nunca é coletado pelo questionário.
   - **PROIBIDO** filtrar histórico via vínculo do paciente (`paciente: { vinculos: { some: { clinicaId } } }`), apenas por `pacienteId` ou montar o filtro de compartilhamento fora do `escopoLeituraHistorico`: a identidade compartilhada do paciente, sozinha, NÃO compartilha o histórico clínico entre clínicas.
   - Antes de usar um `pacienteId`, valide o vínculo com `garantirPacienteVinculado(pacienteId, clinicaId)`; antes de atribuir um profissional (`nutricionistaId`), use `garantirProfissionalVinculado`.
   - Toda FK secundária enviada em `req.body` (`convenioId`, `alimentoId`, `medidaCaseiraId`, `perguntaId`, `exameBaseId`) deve ter pertença comprovada à mesma clínica (ou TACO global).
   - Caso o recurso não exista, pertença a outra clínica ou o paciente não tenha vínculo, lance `new AppError('... não encontrado', 404)`.
3. **Proteção de Dados Clínicos (`clinicalGuard` — LGPD e CFN), RBAC e Contas Ativas**:
   - Dados clínicos (Prontuário, Evolução Clínica, Medidas Antropométricas, Planos Alimentares, Exames e Avaliações/Questionários respondidos) são exclusivos de profissionais de saúde.
   - Em clínicas (`TipoClinica.CLINICA`), usuários com perfil `SECRETARIA` **NÃO TÊM ACESSO** a rotas clínicas (`403 Forbidden`), não podem receber dados clínicos aninhados em rotas cadastrais (`/pacientes`, `/agendamentos`, `/relatorios`, `/dashboard`) e **não podem gerenciar** `clinica`, `assinaturas`, `convenios` (escrita) ou `alimentos`/`exames`/`questionarios` (escrita).
   - **Matriz de permissões** (tabela única na seção 3 da regra 02, SAASN-201): o `PROPRIETARIO` (dono, um por clínica) pode tudo e é o único que edita os dados da clínica, troca o modo, cuida da parte financeira de `/assinaturas` e concede, edita ou exclui `ADMIN`. O `ADMIN` é gestor operacional: gerencia só `NUTRICIONISTA` e `SECRETARIA` e nunca mexe em outro `ADMIN`. Excluir paciente é só do `PROPRIETARIO` e do `ADMIN`. Ninguém mexe no vínculo do proprietário; não existe regra de "último `ADMIN`".
   - `SECRETARIA` **só cria e edita usuários `SECRETARIA`** da clínica (SAASN-175): **nunca** concede perfil clínico (`ADMIN`/`NUTRICIONISTA`), nunca edita dados (senha, e-mail, nome, CRN) de um usuário clínico, não altera o próprio perfil nem exclui usuários (exclusão é `roleGuard('ADMIN')`). Conceder perfil clínico ou tomar a conta de um clínico daria acesso a prontuário.
   - Toda rota `POST`/`PUT`/`PATCH` com payload exige `validate(schema)` do Zod. Clínicas inativas (`Clinica.ativa = false`) e vínculos inativos (`ClinicaUsuario.status = INATIVO`) são bloqueados no login, no refresh e em toda requisição autenticada.
   - Em consultórios individuais (`TipoClinica.AUTONOMO`), o acesso é permitido conforme regra do `clinicalGuard`.
4. **Motor de Planos (*Entitlements*) e Isolamento do `/backoffice`**:
   - Proibido checar nomes de planos (`if (plano === 'PRO')`); utilize `featureGuard` nas rotas, `assertQuota` dentro de `comTravaDaClinica` nos services (gravando pelo mesmo `tx`) e `useEntitlements()` no frontend (ver `.agents/rules/05-saas-planos-e-backoffice.md` e o passo a passo em `.agents/skills/aplicar-entitlements/SKILL.md`).
   - Cotas de assentos contam **vínculos `ClinicaUsuario` ATIVOS da clínica** (nunca usuários globais).
   - O Operador da Plataforma (dono/equipe do SaaS, antigo "Super Admin"; `/api/backoffice/*`) usa tabela `OperadorPlataforma` e JWT dedicados, com `BackofficeAuditLog` e zero exposição de prontuários nominais (LGPD/CFN).
5. **Datas sem Deslocamento de Fuso Horário**:
   - Datas puras (como `dataNascimento`, `data` da medida ou `dataResultado` de exame) devem ser formatadas com `{ timeZone: 'UTC' }` ou ISO `YYYY-MM-DD` para evitar recuo de 1 dia no fuso `America/Sao_Paulo` (`-03:00`).

---

## 4. Metodologia TDD e Qualidade Obrigatória

Todo desenvolvimento de feature ou correção de bug segue o ciclo **Red → Green → Refactor**:
1. Escreva ou atualize o teste unitário primeiro (`*.spec.ts`).
2. Implemente o código mínimo necessário para o teste passar.
3. Toda rota nova da API (clínica ou não) deve ser declarada em `MATRIZ_ROTAS` (`apps/api/src/test/matriz-rotas.ts`); sem isso o `npm test` falha. Se for endpoint clínico, adicione-o também na matriz `clinicalEndpoints` em `apps/api/src/test/clinical-authorization.spec.ts`.
4. Antes de finalizar qualquer tarefa, execute e garanta `0` erros em:
   - `npm run lint` (TypeScript `tsc --noEmit` em todos os pacotes)
   - `npm test` (Vitest em `@nutricao/api` e `@nutricao/web`)
   - `npm run build` (Build completo via Turborepo)

---

## 5. Convenções de Git, Branches (GitFlow) e Commits
- **Branches (GitFlow)**:
  - `main`: Branch de produção protegida (só aceita PRs vindos de `develop` ou `hotfix/*`, validado pelo CI). **Manuseio exclusivamente manual**: nenhum agente abre PR com base `main`, faz merge ou push nela; todo PR de agente vai para a `develop` (regra 04, seção 0).
  - `develop`: Branch de integração contínua. Toda nova branch de desenvolvimento deve sair da `develop` e fazer merge na `develop`.
  - `feat/<modulo>-<descricao>`: Novas funcionalidades (PR para `develop`).
  - `fix/<modulo>-<descricao>`: Correções de bugs (PR para `develop`).
  - `refactor/<modulo>-<descricao>`: Refatorações arquiteturais sem mudança de comportamento externo (PR para `develop`).
  - `hotfix/<descricao>`: Correções emergenciais em produção (única que pode abrir PR direto para `main` além da `develop`; esse PR é aberto e mergeado manualmente pelo humano).
- **Conventional Commits**:
  - Formato: `<tipo>(<escopo>): <descrição curta no imperativo>`
  - Exemplos: `feat(plano-alimentar): adiciona calculadora de GET por g/kg`, `refactor(prontuario): extrai prontuario.service do controller`.

---

## 6. Regras e Skills Disponíveis no Repositório

> [!IMPORTANT]
> **Espelho obrigatório de skills**: `.agents/skills/` (Antigravity/Gemini) e `.claude/skills/` (Claude Code) devem ser **cópias exatas** um do outro.
> - Toda criação, edição, renomeação ou exclusão de skill em um diretório **deve ser replicada no mesmo commit** no outro.
> - Se os dois diretórios estiverem divergentes (`diff -rq .agents/skills .claude/skills` com saída), **não sincronize por conta própria**: mostre a diferença ao usuário e pergunte qual versão deve ser mantida.

- Regras detalhadas: `.agents/rules/` (`01` a `05`) e plano mestre em `plan/ordem-de-guerra-nutrisaas.md`
- Skills passo a passo (para Gemini/Antigravity e Claude Code):
  - `.agents/skills/especificar-task/SKILL.md` (Quebra ideias/épicos em tasks mastigadas para IA)
  - `.agents/skills/docknotes-board/SKILL.md` (Leitura, criação e movimentação de cards no DockNotes via MCP `docknotes`)
  - `.agents/skills/executar-task/SKILL.md` (Fluxo ponta a ponta para implementar uma issue `SAASN-XX`)
  - `.agents/skills/criar-modulo-api/SKILL.md`
  - `.agents/skills/aplicar-entitlements/SKILL.md` (Liga um módulo aos limites do plano: `featureGuard`, `assertQuota` em `comTravaDaClinica`, chave nova no catálogo, `useEntitlements` e `402` no front)
  - `.agents/skills/criar-calculo-nutricional/SKILL.md`
  - `.agents/skills/padronizar-modulo/SKILL.md`
  - `.agents/skills/pre-pr-check/SKILL.md`
  - `.agents/skills/gerar-descricao-pr/SKILL.md`
  - `.agents/skills/sincronizar-plano/SKILL.md` (Audita se o plano e o backlog ficaram para trás em relação às regras, aos PRs, ao código e ao board)


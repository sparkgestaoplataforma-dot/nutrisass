# Regra 02 — Regras de Negócio, Multi-Tenancy, RBAC e Segurança Clínica

## 1. Identidades Globais e Vínculos
- `Usuario` e `Paciente` são identidades globais, sem `clinicaId` nem `perfil`.
- `ClinicaUsuario` guarda `perfil` e `status` (ATIVO/INATIVO) do usuário em cada clínica. Um mesmo usuário pode ser ADMIN na clínica A e SECRETARIA na clínica B.
- `ClinicaPaciente` representa o cadastro do paciente em cada clínica e guarda o `convenioId` e o `status` daquele contexto.
- A sessão (JWT: `userId`, `sid`, `clinicaId`) tem duas fases:
  - **Sem clínica** (`clinicaId: null`): aberta pelo login (e-mail + senha). Só acessa as rotas da própria sessão (`authSessaoMiddleware`): `GET /auth/clinicas`, `POST /auth/selecionar-clinica`, `POST /auth/sair-clinica` e `POST /auth/logout`. Qualquer outra rota responde `403` com `codigo: CLINICA_NAO_SELECIONADA`.
  - **Com clínica ativa**: definida em `POST /auth/selecionar-clinica` após validar o vínculo no servidor. A seleção é **sempre** exibida após o login, mesmo com uma única clínica. Selecionar/sair reemite os tokens no mesmo `sid` e revoga o access token anterior.
- O `authMiddleware` resolve `perfil` e `tipoClinica` a partir do vínculo ATIVO em toda requisição: vínculo inativado ou removido (ou clínica desativada) deixa de autorizar imediatamente, mesmo com token válido.
- Encerrar um vínculo nunca exclui a identidade global nem os registros históricos.
- Helpers obrigatórios (`apps/api/src/modules/vinculos/infra/vinculos.service.ts`):
  - `garantirPacienteVinculado(pacienteId, clinicaId)` antes de usar um `pacienteId` (404 se não houver vínculo).
  - `garantirProfissionalVinculado(usuarioId, clinicaId, perfis)` antes de atribuir um profissional (ex.: `nutricionistaId` de agendamento).
  - `buscarVinculoUsuarioAtivo(usuarioId, clinicaId)` para resolver perfil/tipo.

## 2. Isolamento Multi-Tenant (`clinicaId`) — Histórico e FKs do Payload
- Toda consulta ou mutação no banco de dados deve ser restrita ao `clinicaId` do usuário autenticado (`getClinicaId(req)`).
- Registros históricos (`Agendamento`, `EvolucaoClinica`, `Medida`, `SolicitacaoExame`, `PlanoAlimentar`, `Avaliacao`) têm `clinicaId` próprio:
  - Na criação: validar o vínculo do paciente com `garantirPacienteVinculado` e gravar `clinicaId` do token.
  - Na listagem por `pacienteId`: `where: await escopoLeituraHistorico(pacienteId, clinicaId)` (`vinculos.service.ts`).
  - Na leitura por `id`: `where: { id, ...(await escopoLeituraRegistro(clinicaId, pacienteId?)) }` — sem `pacienteId` (query opcional `?pacienteId=`), apenas a própria clínica.
  - Na edição/exclusão por `id`: buscar antes com `findFirst({ where: { id, clinicaId } })`. **Nunca** executar `update` ou `delete` pelo `id` sem antes confirmar que o registro pertence à `clinicaId` do token.
- **Compartilhamento do histórico (consentimento global do paciente)**:
  - `Paciente.termoAssinado = true` autoriza as clínicas vinculadas ao paciente a **CONSULTAR** os registros históricos produzidos nas outras clínicas vinculadas. É coletado no questionário respondido pelo paciente; recusa mantém `false`; não há revogação neste escopo.
  - Exige vínculo **ATIVO** da clínica da sessão com o paciente (vínculo encerrado lê só o próprio histórico) e continua sujeito ao `clinicalGuard`.
  - **Nunca** autoriza editar ou excluir registros de outra clínica: a clínica de origem (`clinicaId` do registro) é a proprietária. Respostas de leitura incluem `clinica: { nome }` para identificar a origem.
- **PROIBIDO**: filtrar histórico apenas por `pacienteId`, via vínculo do paciente (`paciente: { vinculos: { some: { clinicaId } } }`), ou montar o filtro de compartilhamento fora de `escopoLeituraHistorico`.
- **Validação Obrigatória de Chaves Estrangeiras (FKs) do Payload (Anti-IDOR Cross-Tenant)**:
  - Jamais confie em IDs secundários enviados em `req.body` ou `req.query`. Antes de gravar, valide no Service:
    - `pacienteId`: `garantirPacienteVinculado(pacienteId, clinicaId)`.
    - `nutricionistaId` (ou qualquer profissional): `garantirProfissionalVinculado(usuarioId, clinicaId, ['NUTRICIONISTA', 'ADMIN'])` — vínculo `ClinicaUsuario` ATIVO na clínica.
    - `convenioId`: deve existir em `Convenio` com `{ id: convenioId, clinicaId }`.
    - `alimentoId` e `medidaCaseiraId`: o `Alimento` deve ter `clinicaId: null` (TACO global) **ou** `clinicaId` igual ao da clínica; a `MedidaCaseira` deve pertencer ao respectivo `alimentoId`.
    - `perguntaId` (inclusive em rotas públicas de resposta): deve pertencer a um `Modulo` cujo `questionarioId` seja exatamente o do questionário sendo respondido.
    - `exameBaseId` / `questionarioId`: devem pertencer à `clinicaId` (ou item base global válido).

## 3. Controle de Acesso por Perfil (RBAC) e `clinicalGuard`
- O `perfil` usado por `roleGuard` e `clinicalGuard` é o do vínculo ATIVO na clínica da sessão. `roleGuard` não substitui a validação de vínculo (que já ocorre no `authMiddleware`).
- Existem dois modos de operação de clínica (`TipoClinica`):
  - `CLINICA`: Múltiplos usuários (`ADMIN`, `NUTRICIONISTA`, `SECRETARIA`).
  - `AUTONOMO`: Consultório individual (`roleGuard` e `clinicalGuard` liberam acesso à própria clínica).
- **Matriz Obrigatória em `TipoClinica.CLINICA`**:
  1. **Rotas Clínicas (`clinicalGuard` — `ADMIN` e `NUTRICIONISTA` apenas; `SECRETARIA` recebe `403`)**:
     - `/api/prontuario/*` (evoluções e medidas)
     - `/api/planos-alimentares/*`
     - `/api/avaliacoes/*` e `/api/pacientes/:id/avaliacoes`
     - `/api/exames/paciente/*`, `/api/exames/resultado` e `DELETE /api/exames/:id`
     - Em `GET /api/pacientes/:id`, `GET /api/agendamentos`, `GET /api/relatorios` e `GET /api/dashboard`, **jamais** inclua relações clínicas (`evolucoes`, `medidas`, `planosAlimentares`, `avaliacoesQuestionarios`) para `SECRETARIA`.
  2. **Gestão de Usuários (`roleGuard('ADMIN', 'SECRETARIA')` para criar/editar; `roleGuard('ADMIN')` para excluir)**:
     - `SECRETARIA` **pode** criar e editar usuários da clínica (vínculos `ClinicaUsuario`).
     - `SECRETARIA` **nunca** pode: conceder o perfil `ADMIN`, editar/alterar um usuário `ADMIN`, alterar o próprio perfil/vínculo (anti-autopromoção) nem excluir usuários. Violação → `403`.
     - **Ninguém** (nem outro `ADMIN`) pode inativar, excluir ou rebaixar o proprietário da clínica (`Clinica.proprietarioUsuarioId`, ver regra 05) → `403`.
     - Essas travas vivem no Service (`garantirPermissaoSobrePerfil` em `usuarios.service.ts`), não apenas na rota.
  3. **Gestão Administrativa e Financeira (`roleGuard('ADMIN')` obrigatório)**:
     - Edição de dados organizacionais e transição de modo em `/api/clinica/*`.
     - Gestão de planos, add-ons e faturas em `/api/assinaturas/*`.
     - Criação, edição e exclusão de `/api/convenios/*` (`SECRETARIA` possui apenas leitura `GET` para agendar/emitir guia).
  4. **Catálogos Clínicos da Clínica (`roleGuard('ADMIN', 'NUTRICIONISTA')` para escrita)**:
     - Criação, edição e exclusão de `alimentos` customizados, `exames` base e estrutura de `questionarios`/`modulos` são restritos a `ADMIN` e `NUTRICIONISTA` (`SECRETARIA` não pode criar, editar ou excluir).

## 4. Autenticação, Status de Conta, Validação Zod e Transações
1. **Bloqueio de Contas e Vínculos Inativos**:
   - "Vínculo válido" = `ClinicaUsuario.status === 'ATIVO'` **e** `Clinica.ativa === true` (`buscarVinculoUsuarioAtivo`). Somente clínicas com vínculo válido são listadas e podem ser selecionadas (`403` caso contrário). Refresh e toda requisição autenticada com clínica (`authMiddleware`) recusam a sessão sem vínculo válido (`401`), invalidando o refresh token da sessão.
   - A sessão é identificada por `sid`; o refresh token fica no Redis em `refresh:${userId}:${sid}` e deve ser exatamente igual ao enviado. Sempre que novos tokens forem emitidos (login, refresh, seleção/saída de clínica, onboarding, mudança de modo da clínica), o novo `refreshToken` **deve** substituir o anterior no Redis.
2. **Proibição de Mass Assignment (Zod Obrigatório)**:
   - Toda rota `POST`, `PUT` ou `PATCH` que receba corpo (`req.body`) **deve** possuir middleware `validate(schema)` com schema definido em `@nutricao/shared`. É proibido passar `req.body` não validado para Services/Prisma.
   - `clinicaId`, `usuarioId` (responsável pelo registro) e `perfil` **nunca** vêm do corpo: são sempre extraídos da sessão.
3. **Integridade, Transações e Erros do Prisma**:
   - Validações seguidas de escrita sujeitas a condição de corrida (ex.: checagem de conflito de horário em `Agendamento` ou checagem de limite de cota `assertQuota`) devem executar dentro de `prisma.$transaction`.
   - CPF (`Usuario.cpf` e `Paciente.cpf`) é normalizado (apenas dígitos, `cpf.schema.ts`) e **único globalmente** quando informado; colisão de unicidade (`P2002`) vira `409`.
   - O `errorHandler` global deve capturar `PrismaClientKnownRequestError` (`P2002` → `409 Conflito`, `P2003` → `400/409 Vínculo inválido`, `P2025` → `404 Não encontrado`) sem expor stack/SQL ao cliente.

## 5. Regras de Negócio Nutricionais e Datas
1. **Medidas Caseiras no Plano Alimentar**:
   - Valores nutricionais na tabela `Alimento` (TACO) referem-se sempre a **100g** (`_basePer100`).
   - Com medida caseira ativa (`medidaCaseiraId`), a quantidade em gramas real é `quantidade * medidaCaseira.quantidadeEmGramas`.
   - Medidas redundantes (`"g"`, `"grama"`, `"gramas"`) devem ser filtradas na UI.
2. **Classificação de IMC por Faixa Etária**:
   - Adultos (`< 60` anos): **OMS** (Eutrofia: `18.5` a `24.9 kg/m²`).
   - Idosos (`>= 60` anos): **Lipschitz / OPAS** (Baixo peso `< 22`, Eutrofia `22` a `27`, Excesso de peso `> 27 kg/m²`).
3. **Resumo do Plano Alimentar**:
   - Builder e View do nutricionista somam a **Opção Principal (`opcoes[0]`)** de cada refeição; no PDF do paciente, respeita-se a escolha de exibição do profissional.
4. **Datas sem Deslocamento de Fuso Horário**:
   - Datas puras (`dataNascimento`, `data` da medida, `dataResultado` de exame) devem ser formatadas com `{ timeZone: 'UTC' }` ou ISO `YYYY-MM-DD`.

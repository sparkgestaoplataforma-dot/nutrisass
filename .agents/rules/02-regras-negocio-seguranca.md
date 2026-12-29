# Regra 02 — Regras de Negócio, Multi-Tenancy, RBAC e Segurança Clínica

## 1. Identidades Globais e Vínculos
- `Usuario` e `Paciente` são identidades globais, sem `clinicaId` nem `perfil`.
- `ClinicaUsuario` guarda `perfil` e `status` (ATIVO/INATIVO) do usuário em cada clínica. Um mesmo usuário pode ser ADMIN na clínica A e SECRETARIA na clínica B.
- `ClinicaPaciente` representa o cadastro do paciente em cada clínica: guarda a **ficha cadastral daquela clínica** (nome, contatos, endereço, documentos, carteira), o `convenioId` e o `status`. Toda operação no contexto da clínica lê e grava a ficha do vínculo (`pacienteNaClinica`/`fichaDoPaciente` em `vinculos.service.ts`); não há sincronização entre fichas nem com `Paciente`.
- **Dados globais do paciente**: `Paciente.cpf`, `sexo` e `dataNascimento` (e o `email` de identidade, destino das solicitações de consentimento). Não são alterados por cadastro/edição comuns de uma clínica; a correção usa `PATCH /pacientes/:id/identidade`, aceita somente quando o paciente não tem vínculo com nenhuma outra clínica (`409 IDENTIDADE_COMPARTILHADA`). `Paciente` guarda **somente** esses dados: a ficha cadastral (nome, contatos, endereço, documentos, carteira) existe apenas em `ClinicaPaciente`, sem cópia na identidade global (SAASN-195). Telas e rotas leem o nome sempre da ficha da clínica; a tela pública do questionário usa `GET /pacientes/:id/questionarios/:questionarioId/nome`, que lê a ficha da clínica dona do questionário e só com vínculo `ATIVO`.
- **Cadastro x vinculação**: `POST /pacientes` só cria paciente NOVO (CPF existente → `409 PACIENTE_CPF_CADASTRADO`). `POST /pacientes/verificar-cpf` devolve apenas a situação (`DISPONIVEL`/`CADASTRADO`/`JA_VINCULADO`), nunca dados. `POST /pacientes/vincular` cria a ficha desta clínica (sexo/nascimento descartados) e a solicitação de consentimento na mesma transação, com a identidade bloqueada (`FOR UPDATE`).
- A sessão (JWT: `userId`, `sid`, `clinicaId`) tem duas fases:
  - **Sem clínica** (`clinicaId: null`): aberta pelo login (e-mail + senha). Só acessa as rotas da própria sessão (`authSessaoMiddleware`): `GET /auth/clinicas`, `POST /auth/selecionar-clinica`, `POST /auth/sair-clinica` e `POST /auth/logout`. Qualquer outra rota responde `403` com `codigo: CLINICA_NAO_SELECIONADA`.
  - **Com clínica ativa**: definida em `POST /auth/selecionar-clinica` após validar o vínculo no servidor. A seleção é **sempre** exibida após o login, mesmo com uma única clínica. Toda emissão de tokens (login, refresh, seleção/saída de clínica) gera um **novo `ctx`** no mesmo `sid`: um access token só é aceito se não estiver na blacklist (`bl:`) e se o seu `ctx` for o do refresh token vigente da sessão no Redis (`autenticarAccessToken`). Refresh e troca de clínica (novo `ctx`) e logout (registro removido + blacklist do token apresentado) invalidam todos os access tokens anteriores da sessão.
- O `authMiddleware` resolve `perfil` e `tipoClinica` a partir do vínculo ATIVO em toda requisição: vínculo inativado ou removido (ou clínica desativada) deixa de autorizar imediatamente, mesmo com token válido, com `403 VINCULO_INATIVO` (a autenticação continua válida; o cliente volta à seleção de clínica sem logout).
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
- **Compartilhamento do histórico (termo aceito pelo paciente, por clínica solicitante)**:
  - Um `AceiteTermo` **ACEITO e não revogado** do termo `COMPARTILHAMENTO_DE_DADOS_PACIENTE`, para o paciente e com `clinicaSolicitanteId` = clínica da sessão, autoriza ESSA clínica a **CONSULTAR todo o histórico** do paciente, de qualquer clínica de origem. O aceite concedido a uma clínica nunca autoriza outra. O vínculo sozinho não compartilha nada.
  - O termo é solicitado pela clínica (vinculação ou `POST /pacientes/:id/compartilhamento/solicitar`) e decidido pelo paciente no fluxo público `/consentimentos` (link com token de uso único, armazenado só como hash, com validade; confirmação de CPF + data de nascimento; aceite/recusa por `UPDATE` condicional atômico). A revogação é feita SOMENTE pelo paciente (link de revogação + CPF/nascimento) e vale imediatamente; nenhuma clínica revoga em nome do paciente. A rota de questionário **não** registra consentimento.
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
- Perfis (`Perfil`): `PROPRIETARIO` (dono e responsável financeiro, exatamente um por clínica, profissional clínico), `ADMIN` (gestor operacional delegado pelo proprietário, com acesso clínico), `NUTRICIONISTA` e `SECRETARIA` (recepção, sem acesso clínico).
- `roleGuard(...)` **sempre** deixa passar o `PROPRIETARIO`; rotas exclusivas do proprietário usam `roleGuard('PROPRIETARIO')`; as **financeiras** (preço contratado, faturas) usam `proprietarioGuard`, que não libera os demais perfis no modo `AUTONOMO`.
- Existem dois modos de operação de clínica (`TipoClinica`):
  - `CLINICA`: múltiplos usuários, com a matriz abaixo.
  - `AUTONOMO`: consultório individual; o único vínculo ativo é o do proprietário (`roleGuard` e `clinicalGuard` liberam o acesso à própria clínica).
- **Matriz Obrigatória em `TipoClinica.CLINICA`** (SAASN-201; fonte única, espelhada no plano mestre, seção 2.2):

| Ação | PROPRIETARIO | ADMIN | NUTRICIONISTA | SECRETARIA |
| :--- | :---: | :---: | :---: | :---: |
| Editar dados da clínica (`PUT /clinica`) | ✅ | ❌ | ❌ | ❌ |
| Trocar o modo CLINICA/AUTONOMO (`PUT /clinica/tipo`) | ✅ | ❌ | ❌ | ❌ |
| Plano, add-ons e faturas contratados (`GET /assinaturas/minha-assinatura` e o resto da parte financeira de `/assinaturas`) | ✅ | ❌ | ❌ | ❌ |
| Ver limites e uso (`GET /assinaturas/meus-limites`) | ✅ | ✅ | ✅ | ✅ |
| Ver a vitrine de planos e add-ons, com o preço de tabela (`GET /assinaturas/catalogo`) | ✅ | ✅ | ✅ | ✅ |
| Transferir a propriedade | ✅ | ❌ | ❌ | ❌ |
| Conceder/retirar o perfil `ADMIN`; editar ou excluir um `ADMIN` | ✅ | ❌ | ❌ | ❌ |
| Criar/editar/excluir `NUTRICIONISTA` | ✅ | ✅ | ❌ | ❌ |
| Criar/editar `SECRETARIA` | ✅ | ✅ | ❌ | ✅ |
| Excluir `SECRETARIA` | ✅ | ✅ | ❌ | ❌ |
| Editar os próprios dados pessoais na gestão de usuários (sem trocar o perfil) | ✅ | ✅ | ❌ | ✅ |
| Cadastrar e editar a ficha do paciente | ✅ | ✅ | ✅ | ✅ |
| Excluir paciente (`DELETE /pacientes/:id`, encerra o vínculo) | ✅ | ✅ | ❌ | ❌ |
| Anonimizar a ficha do paciente (LGPD, `POST /pacientes/:id/anonimizar`; item 6 da seção 4.1) | ✅ | ✅ | ❌ | ❌ |
| Ver e liberar vagas de alimento presas em planos de pacientes inativos (`/alimentos/vagas-presas` e `/alimentos/:id/liberar-vaga`; item 7 da seção 4.1) | ✅ | ✅ | ❌ | ❌ |
| Convênios: criar, editar, excluir | ✅ | ✅ | ❌ | ❌ (só leitura) |
| Catálogos clínicos (alimentos, exames base, questionários) | ✅ | ✅ | ✅ | ❌ (exames base: só leitura) |
| Excluir exame base (`DELETE /exames/base/:id`) | ✅ | ✅ | ❌ | ❌ |
| Dados clínicos (`clinicalGuard`) | ✅ | ✅ | ✅ | ❌ |

- **Rotas clínicas (`clinicalGuard`)**, negadas à `SECRETARIA` com `403`:
  - `/api/prontuario/*` (evoluções e medidas), `/api/planos-alimentares/*`, `/api/avaliacoes/*` e `/api/pacientes/:id/avaliacoes`, `/api/exames/paciente/*`, `/api/exames/resultado` e `DELETE /api/exames/:id`.
  - Em `GET /api/pacientes/:id`, `GET /api/agendamentos`, `GET /api/relatorios` e `GET /api/dashboard`, **jamais** inclua relações clínicas (`evolucoes`, `medidas`, `planosAlimentares`, `avaliacoesQuestionarios`) para `SECRETARIA`.
- **Gestão de usuários** (`roleGuard('ADMIN', 'SECRETARIA')` para listar/criar/editar; `roleGuard('ADMIN')` para excluir). A restrição por perfil do alvo vive no Service (`garantirPermissaoSobrePerfil` em `usuarios.service.ts`), não apenas na rota, e lê a mesma tabela que a tela (`perfisGeridosPor` em `@nutricao/shared`):
  - `PROPRIETARIO` → concede, edita e exclui `ADMIN`, `NUTRICIONISTA` e `SECRETARIA`.
  - `ADMIN` → concede, edita e exclui `NUTRICIONISTA` e `SECRETARIA`; **nunca** concede `ADMIN` nem edita/exclui outro `ADMIN` → `403`.
  - `SECRETARIA` → **só** cria e edita `SECRETARIA` (SAASN-175): conceder perfil clínico ou mexer na conta (senha, e-mail) de um clínico daria a ela acesso a prontuário, reservado pela LGPD/CFN a profissionais de saúde. Não altera o próprio perfil (anti-autopromoção) nem exclui usuários. Perfis novos são negados por padrão.
  - **Ninguém** concede o perfil `PROPRIETARIO` nem inativa, exclui ou troca o perfil do proprietário → `403`. Ele mesmo só edita os próprios dados pessoais; o perfil só muda pela transferência de propriedade.
  - **Identidade compartilhada** (SAASN-213): nome, e-mail, CRN e senha de quem também tem vínculo com outra clínica só mudam pela própria pessoa → `403` para outro ator. Conta como alteração só o campo que difere do valor atual (CRN normalizado com `trim() || null`; senha informada sempre conta), lido dentro da transação; o formulário reenvia nome, e-mail e CRN sempre. A própria linha (`id` = ator) não passa por essa trava, e trocar só o perfil do vínculo é permitido. Só os campos alterados são gravados.
  - Não existe regra de "último `ADMIN`" nem de "único usuário": a clínica sempre tem o proprietário e pode ficar sem nenhum `ADMIN`.
  - As checagens rodam dentro de `comTravaDaClinica` (transação que trava a linha da clínica com `FOR NO KEY UPDATE` como primeira instrução, SAASN-219), para o perfil lido não mudar até a gravação.
  - **O perfil do ator é relido depois da trava** (SAASN-214): o `req.user.perfil` vem do `authMiddleware`, lido **antes** da trava, e fica velho se uma transferência de propriedade terminar enquanto a requisição espera. Toda decisão de permissão tomada com a clínica travada usa `relerPerfilDoAtor(tx, clinicaId, usuarioId)` (`vinculos.service.ts`), pela `clinicaId` da sessão; vínculo ausente ou não `ATIVO` → `403` `VINCULO_INATIVO` (o mesmo do `authMiddleware`: a tela volta para a seleção de clínica). A trava depende do isolamento `READ COMMITTED`, padrão do Prisma no Postgres. Os services de gestão recebem só o `usuarioId` do ator, nunca o perfil da sessão. O `roleGuard` continua barrando antes, sem tocar o banco.
- **Transferência de propriedade** (`POST /api/clinica/proprietario`, `roleGuard('PROPRIETARIO')`, SAASN-202): `transferirPropriedade` em `clinica.service.ts`, dentro de `comTravaDaClinica`, confere de novo que o ator ainda é o proprietário (`403`). O destino precisa ter vínculo `ATIVO` nesta clínica (`404`) com perfil `ADMIN` ou `NUTRICIONISTA` (`PERFIS_RECEBEM_PROPRIEDADE`; `SECRETARIA` ou o próprio ator → `400`). O ator vira `ADMIN` **antes** de o destino virar `PROPRIETARIO`, por causa do índice único parcial `clinica_usuario_um_proprietario`. A troca em si é `transferirPropriedadeNaTransacao`, usada também pelo operador em `POST /api/backoffice/clinicas/:clinicaId/transferir-propriedade` (SAASN-251).
- **Gestão administrativa e financeira**: `/api/clinica/*` (dados e modo; `atualizarDadosClinica` e `alterarModoClinica` conferem de novo, com a clínica travada, que o ator ainda é o `PROPRIETARIO`, SAASN-214) usa `roleGuard('PROPRIETARIO')`; as rotas financeiras de `/api/assinaturas/*` usam `proprietarioGuard` (SAASN-236). O status de cobrança em `/meus-limites` segue o mesmo critério: só o `PROPRIETARIO`, nos dois modos. `/api/convenios/*` usa `roleGuard('ADMIN')` para escrita (`SECRETARIA` só lê, para agendar e emitir guia).
- **Catálogos clínicos da clínica** (`roleGuard('ADMIN', 'NUTRICIONISTA')` para escrita): `alimentos` customizados, `exames` base e estrutura de `questionarios`/`modulos`. **Exceção** (SAASN-216): excluir exame base é só da gestão (`roleGuard('ADMIN')`, PROPRIETARIO e ADMIN); o NUTRICIONISTA cria e edita, mas não exclui. As telas de Exames Base (Configurações) e `/exames` (aba "Meus exames") escondem o botão para ele (`podeExcluirExameBase`), escondem criar/editar da `SECRETARIA`, que só consulta (`podeEscreverExameBase`; a aba Exames Base continua visível para ela, porque `GET /exames/base` é de todos e o catálogo não tem dado de paciente), e não oferecem editar nem excluir em exame do catálogo, `isBase` (editar por `podeAlterarExame`; excluir por `!isBase && podeExcluirExameBase`, SAASN-229).

## 4. Autenticação, Status de Conta, Validação Zod e Transações
1. **Bloqueio de Contas e Vínculos Inativos**:
   - "Vínculo válido" = `ClinicaUsuario.status === 'ATIVO'` **e** `Clinica.ativa === true` (`buscarVinculoUsuarioAtivo`). Somente clínicas com vínculo válido são listadas e podem ser selecionadas (`403` caso contrário). Toda requisição autenticada com clínica (`authMiddleware`) sem vínculo válido responde `403 VINCULO_INATIVO`; o refresh de uma sessão cuja clínica deixou de ser válida reemite os tokens **sem clínica** (novo `ctx`), sem encerrar a autenticação.
   - A sessão é identificada por `sid`; o refresh token fica no Redis em `refresh:${userId}:${sid}` e deve ser exatamente igual ao enviado. Sempre que novos tokens forem emitidos (login, refresh, seleção/saída de clínica, onboarding, mudança de modo da clínica), o novo `refreshToken` **deve** substituir o anterior no Redis.
2. **Proibição de Mass Assignment (Zod Obrigatório)**:
   - Toda rota `POST`, `PUT` ou `PATCH` que receba corpo (`req.body`) **deve** possuir middleware `validate(schema)` com schema definido em `@nutricao/shared`. É proibido passar `req.body` não validado para Services/Prisma.
   - `clinicaId`, `usuarioId` (responsável pelo registro) e `perfil` **nunca** vêm do corpo: são sempre extraídos da sessão.
3. **Integridade, Transações e Erros do Prisma**:
   - Validações seguidas de escrita sujeitas a condição de corrida (ex.: checagem de conflito de horário em `Agendamento` ou checagem de limite de cota `assertQuota`) devem executar dentro de `prisma.$transaction` **com a linha-pai bloqueada** (`SELECT ... FOR UPDATE` via `tx.$queryRaw`) antes da checagem — só a transação não impede duas requisições simultâneas de passarem juntas. Ao bloquear mais de uma linha, ordene os IDs (evita deadlock). Para a linha da clínica, use sempre `comTravaDaClinica` (`vinculos.service.ts`): `FOR NO KEY UPDATE` serializa quem trava sem bloquear os INSERTs com FK para a clínica (`FOR UPDATE` conflita com o `FOR KEY SHARE` das checagens de FK). Referências: `comProfissionaisBloqueados` (`agenda.service.ts`), `bloquearIdentidade` (`pacientes.service.ts`).
   - CPF (`Usuario.cpf` e `Paciente.cpf`) é normalizado (apenas dígitos, `cpf.schema.ts`) e **único globalmente** quando informado; colisão de unicidade (`P2002`) vira `409`.
   - O `errorHandler` global captura `PrismaClientKnownRequestError` (`P2002` → `409`, `P2003` → `400`, `P2025` → `404`, `P2028` → `503` "tente novamente", transação interativa fora do prazo, SAASN-225; os mapeados para 5xx continuam indo para o log) com mensagem genérica, sem expor stack/SQL/`meta` (`respostaErroPrisma` em `shared/utils/prisma-errors.ts`). Mensagens específicas (ex.: CPF já cadastrado) continuam sendo `AppError` lançados no Service.
4. **Rotas Públicas e Rate Limit**:
   - Toda rota sem `authMiddleware` (login, refresh, onboarding, recuperação de senha, questionário público, consentimento) **deve** ter um limiter de `shared/middlewares/rateLimiter.ts`, com instância própria por rota (contagens não se somam): rota nova ganha uma instância nova, nunca reaproveita a de outra rota. O `route-authorization-matrix.spec.ts` falha se uma instância for compartilhada.
   - **Única exceção**: as rotas de `/consentimentos` dividem o `consentimentoRateLimiter` (uma cota por IP para o fluxo inteiro), porque são passos de um mesmo fluxo e a força bruta de identidade já é contida pelo bloqueio por solicitação (SAASN-218).
   - Login conta só tentativas falhas (`skipSuccessfulRequests`). Os limiters dependem do IP real: em produção atrás de proxy, `app.set('trust proxy', …)` precisa estar configurado conforme a topologia do deploy.

## 4.1 Exclusão Preserva o Histórico Clínico
1. **Nunca apague (hard delete) registro que possa ser referenciado por histórico.** O prontuário tem guarda legal (CFN) e o histórico de agendamentos/guias TISS, exames e planos precisa continuar íntegro.
   - **Paciente / Usuário**: "excluir" = encerrar o vínculo (`ClinicaPaciente` / `ClinicaUsuario` com `status: INATIVO`). A identidade global nunca é apagada.
   - **Convênio, Exame Base, Alimento, Medida Caseira**: "excluir" = ocultar (`ativo: false`).
2. **Ocultos somem das listagens e buscas** (`where: { ..., ativo: true }` / vínculo `ATIVO`), e editar/excluir um oculto responde `404`. Continuam **válidos como referência** em registros já existentes (editar agendamento ou plano antigo não pode falhar por isso) e na leitura por id usada pelo histórico.
3. **Medidas caseiras na edição do alimento**: mantenha as iguais (nome + gramas), crie as novas ou com gramas alterados e oculte as removidas — planos antigos recalculam macros a partir dos gramas da medida referenciada.
4. **Recriar com chave única de um oculto** (ex.: código do exame por clínica) reativa o mesmo registro em vez de responder `409`.
5. **FKs de histórico com `onDelete: Restrict`** no `schema.prisma` (nunca `SetNull` implícito, que apaga a referência em silêncio). `Cascade` só para filhos que não existem sem o pai (ex.: itens de uma solicitação).
6. **LGPD — pedido de eliminação do titular** (SAASN-195): ocultar não basta. O `PROPRIETARIO` ou o `ADMIN` da clínica **anonimiza a ficha do vínculo** (`POST /pacientes/:id/anonimizar`, com prévia em `GET /pacientes/:id/anonimizacao/previa` para o diálogo de confirmação), em uma única transação e somente na própria clínica:
   - os dados pessoais da ficha `ClinicaPaciente` são apagados (`nome` vira "Paciente anonimizado"), o vínculo fica `INATIVO` e `anonimizadoEm`/`anonimizadoPorUsuarioId` registram quando e quem executou;
   - os agendamentos **futuros** da clínica são apagados (exceção deliberada ao item 1: ainda não são histórico); os passados ficam (guia TISS e dashboard dependem deles), só com `observacao` limpa;
   - a identidade global (`Paciente`/`Usuario`) **nunca** é apagada nem anonimizada, e as fichas de outras clínicas e o histórico clínico não mudam. Como `Paciente` não guarda cópia da ficha (seção 1, "Dados globais do paciente"), a anonimização não deixa dados pessoais da ficha para trás;
   - pacientes já "excluídos" (vínculo `INATIVO`, ainda não anonimizados) aparecem só no filtro **Excluídos** da listagem (`GET /pacientes/inativos`, somente `PROPRIETARIO` e `ADMIN`), que existe apenas para essa ação (exceção ao item 2);
   - uma nova vinculação repõe a ficha e limpa a marca de anonimização. O Operador da Plataforma não anonimiza: o pedido feito à plataforma é repassado à clínica, controladora da ficha.
7. **Liberar a vaga de alimento presa** (SAASN-241, exceção deliberada aos itens 1 e 2): o alimento próprio **já oculto**, usado só em planos de pacientes com vínculo `INATIVO` nesta clínica, pode ser apagado de verdade por `POST /alimentos/:id/liberar-vaga`. O histórico não se perde: antes de apagar, na mesma transação, os itens viram **item livre** (nome, quantidade, unidade e macros gravados; macro nulo é completado a partir do alimento; o peso da medida caseira, que é apagada junto, passa para a unidade: "Fatia" vira "Fatia (30g)"; só a fibra se perde). O paciente e o plano não mudam.
   - Cada paciente precisa estar inativo há 30 dias ou mais, contados por dia no horário de Brasília (`ClinicaPaciente.inativadoEm`, `CARENCIA_LIBERAR_VAGA_DIAS`) ou ter a ficha anonimizada (libera na hora); antes disso, `409` com a data. `inativadoEm` anda junto com o `status` (CHECK `clinica_paciente_inativacao_chk`): toda escrita que encerra o vínculo grava a data, e a que reativa limpa.
   - A lista (`GET /alimentos/vagas-presas`) traz nomes de pacientes excluídos, por isso segue o grupo de `GET /pacientes/inativos`.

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

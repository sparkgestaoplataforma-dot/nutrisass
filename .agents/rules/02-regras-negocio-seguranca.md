# Regra 02 — Regras de Negócio, Multi-Tenancy e Segurança Clínica

## 1. Identidades Globais e Vínculos
- `Usuario` e `Paciente` são identidades globais, sem `clinicaId` nem `perfil`.
- `ClinicaUsuario` guarda `perfil` e `status` (ATIVO/INATIVO) do usuário em cada clínica. Um mesmo usuário pode ser ADMIN na clínica A e SECRETARIA na clínica B.
- `ClinicaPaciente` representa o cadastro do paciente em cada clínica e guarda o `convenioId` daquele contexto.
- A sessão (JWT) representa **uma clínica ativa**. O `authMiddleware` resolve `perfil` e `tipoClinica` a partir do vínculo ATIVO em toda requisição: vínculo inativado ou removido deixa de autorizar imediatamente, mesmo com token válido.
- Encerrar um vínculo nunca exclui a identidade global nem os registros históricos.
- Helpers obrigatórios (`apps/api/src/modules/vinculos/infra/vinculos.service.ts`):
  - `garantirPacienteVinculado(pacienteId, clinicaId)` antes de usar um `pacienteId` (404 se não houver vínculo).
  - `garantirProfissionalVinculado(usuarioId, clinicaId, perfis)` antes de atribuir um profissional (ex.: `nutricionistaId` de agendamento).
  - `buscarVinculoUsuarioAtivo(usuarioId, clinicaId)` para resolver perfil/tipo.

## 2. Isolamento Multi-Tenant (`clinicaId`)
- Toda consulta ou mutação no banco de dados deve ser restrita ao `clinicaId` do usuário autenticado (`getClinicaId(req)`).
- Registros históricos (`Agendamento`, `EvolucaoClinica`, `Medida`, `SolicitacaoExame`, `PlanoAlimentar`, `Avaliacao`) têm `clinicaId` próprio:
  - Na criação: validar o vínculo do paciente com `garantirPacienteVinculado` e gravar `clinicaId` do token.
  - Na listagem por `pacienteId`: `where: { pacienteId, clinicaId }`.
  - Na leitura/edição/exclusão por `id`: buscar antes com `findFirst({ where: { id, clinicaId } })`. **Nunca** executar `update` ou `delete` pelo `id` sem antes confirmar que o registro pertence à `clinicaId` do token.
- **PROIBIDO**: filtrar histórico apenas por `pacienteId`, ou via vínculo do paciente (`paciente: { vinculos: { some: { clinicaId } } }`). O paciente compartilhado entre clínicas NÃO compartilha o histórico clínico.
- Ao associar entidades (convênio, exame-base, questionário, alimento, medida caseira, profissional), confirmar que pertencem à clínica ativa.

## 3. Controle de Acesso Clínico (`clinicalGuard` e Perfis)
- O `perfil` usado por `roleGuard` e `clinicalGuard` é o do vínculo ATIVO na clínica da sessão. `roleGuard` não substitui a validação de vínculo (que já ocorre no `authMiddleware`).
- Existem dois modos de operação de clínica (`TipoClinica`):
  - `CLINICA`: Múltiplos usuários (`ADMIN`, `NUTRICIONISTA`, `SECRETARIA`).
  - `AUTONOMO`: Consultório individual (1 único profissional com acesso completo).
- Em `CLINICA`, o perfil `SECRETARIA` possui acesso **estritamente administrativo/cadastral** (agenda, cadastro de pacientes, convênios, guia TISS, relatórios financeiros/agendamentos).
- O perfil `SECRETARIA` em `CLINICA` é bloqueado (`403 Forbidden`) pelo `clinicalGuard` em todos os endpoints de:
  - `/api/prontuario/*` (evoluções e medidas)
  - `/api/planos-alimentares/*`
  - `/api/avaliacoes/*` e `/api/pacientes/:id/avaliacoes`
  - `/api/exames/paciente/*`, `/api/exames/resultado` e `DELETE /api/exames/:id`
- Em `GET /api/pacientes/:id`, `GET /api/agendamentos`, `GET /api/relatorios` e `GET /api/dashboard`, jamais inclua relações clínicas (`evolucoes`, `medidas`, `planosAlimentares`, `avaliacoesQuestionarios`) quando o usuário não possuir acesso clínico.

## 4. Regras de Negócio Nutricionais
1. **Medidas Caseiras no Plano Alimentar**:
   - Os valores nutricionais na tabela `Alimento` (TACO) são sempre referentes a **100g** (`_basePer100`).
   - Quando uma medida caseira (`medidaCaseiraId`) está ativa, a quantidade em gramas real do item é `quantidade * medidaCaseira.quantidadeEmGramas`.
   - Medidas redundantes com nome `"g"`, `"grama"` ou `"gramas"` vindas do banco devem ser filtradas na UI para não duplicar a unidade padrão `"g"`.
2. **Classificação de IMC por Faixa Etária**:
   - Adultos (`< 60` anos): Critério **OMS** (Eutrofia: `18.5` a `24.9 kg/m²`).
   - Idosos (`>= 60` anos): Critério **Lipschitz / OPAS** (Baixo peso `< 22`, Eutrofia `22` a `27`, Excesso de peso `> 27 kg/m²`).
3. **Resumo do Plano Alimentar**:
   - Na tela do nutricionista (Builder e View), o resumo diário soma a **Opção Principal (`opcoes[0]`)** de cada refeição.
   - No PDF do paciente, o nutricionista pode escolher se deseja exibir ou ocultar as calorias/macros e se prefere o cálculo pela Opção Principal ou pela Média das opções.


# Regra 05 — Motor de Planos (Entitlements), Add-ons e Painel Super Admin

## 1. Motor de *Entitlements* (Proibido `if (plano === 'PRO')`)
- O código de aplicação **jamais** deve verificar nomes de planos diretamente (`if (clinica.plano === 'GRATUITO')`).
- Todo controle comercial é resolvido em um objeto efetivo `ClinicaEntitlements` (`Plano Base + Add-ons Ativos + Overrides do SuperAdmin`), cacheado no Redis (`entitlements:${clinicaId}`):
  1. **Feature Flag (`boolean`)**: Verificada nas rotas via middleware `featureGuard('chave')` → retorna HTTP `402` (`code: 'FEATURE_LOCKED'`) quando desabilitada.
  2. **Quota (`number | null`, onde `null` = ilimitado)**: Verificada dentro de `prisma.$transaction` nos Services via `assertQuota(tx, clinicaId, 'chave', totalAtual)` → retorna HTTP `402` (`code: 'QUOTA_EXCEEDED'`) quando atingida.
- **Nome do Módulo**: Use `apps/api/src/modules/assinaturas/` (o diretório `modulos/` já pertence às seções de questionários).
- **Frontend**: Componentes consultam limites e uso via hook `useEntitlements()` e disparam modal de upgrade ao receber `402`.

## 2. Matriz Oficial do Plano Gratuito e Add-ons
- **Liberado / Ilimitado no Gratuito**: Escolha entre modo `AUTONOMO`/`CLINICA`, cadastro de `Pacientes`, `Agendamentos`, `Evoluções`, `Medidas`, `Planos Alimentares de pacientes`, `Exames` e `Convênios/TISS`.
- **Controlado por Cota ou Feature no Gratuito**:
  - `max_profissionais_clinicos`: `1` grátis; expansível por pacotes multiplicáveis.
  - `max_secretarias`: `1` grátis; expansível por pacotes multiplicáveis.
  - `max_templates_plano`: `2` modelos (`isTemplate = true`) grátis; *add-on* destrava ilimitado.
  - `max_questionarios`: `1` questionário grátis; *add-on* destrava ilimitado.
  - `max_alimentos_custom`: `10` alimentos próprios (`clinicaId != null`) grátis; *add-on* destrava ilimitado.
  - `relatorios_completos`: no Gratuito restrito aos últimos `30 dias`; *add-on* destrava histórico completo/impressão.
- **Contagem de Assentos (Identidades Globais)**:
  - Assento = **vínculo `ClinicaUsuario` com `status = ATIVO` na clínica** — nunca o `Usuario` global. Um mesmo usuário vinculado a duas clínicas ocupa um assento em cada uma.
    - `max_profissionais_clinicos` → `count(ClinicaUsuario { clinicaId, status: ATIVO, perfil: { in: [ADMIN, NUTRICIONISTA] } })`.
    - `max_secretarias` → `count(ClinicaUsuario { clinicaId, status: ATIVO, perfil: SECRETARIA })`.
  - `assertQuota` é obrigatório (dentro de `$transaction`) em **toda transição que ocupa assento**: criar vínculo (usuário novo ou existente), **reativar** vínculo `INATIVO → ATIVO` (inclusive a reativação automática ao revincular) e **trocar de perfil entre categorias** (ex.: `SECRETARIA → NUTRICIONISTA`).
  - Pacientes (`ClinicaPaciente`) continuam ilimitados no Gratuito.
- **Proprietário da Clínica (`Clinica.proprietarioUsuarioId`)**:
  - Toda clínica tem exatamente um proprietário: FK `Clinica.proprietarioUsuarioId → Usuario`, gravada no onboarding (`realizarOnboardingClinica`) com o usuário que criou a clínica. Clínicas existentes recebem por *backfill* o `ADMIN` ATIVO mais antigo.
  - O vínculo do proprietário é sempre `ADMIN` + `ATIVO`: **ninguém** (outro `ADMIN`, `SECRETARIA` ou o job de downgrade) pode inativar, excluir ou rebaixar o perfil dele → `403`.
  - Transferência de propriedade: apenas o próprio proprietário (para outro `ADMIN` ATIVO da clínica, em `$transaction`) ou o Super Admin (com registro em `BackofficeAuditLog`).
  - O proprietário é o responsável financeiro: destinatário das faturas, avisos de `EM_TOLERANCIA` e decisões de plano. Ele ocupa 1 assento de `max_profissionais_clinicos`.
- **Psicologia de Vitrine (Ancoragem Reversa)**: A tela de planos destaca a economia mensal do plano Personalizável (*"Você economiza R$ X/mês"*) frente ao Plano Completo/VIP (âncora) e aplica *Teto Inteligente* caso a soma de *add-ons* alcance o Plano Completo.

## 3. Cobrança Consolidada, Tolerância e Downgrade sem Perda de Dados
1. **Fatura Mensal Única e `PaymentProvider` Desacoplado**:
   - Todos os *add-ons* ativos da clínica são consolidados em uma única fatura mensal (`Fatura` + `FaturaItem`), integrada via interface `PaymentProvider` (Asaas/Stripe).
   - Adição de *add-on* no meio do ciclo cobra valor proporcional (*pro-rata*); remoção agenda `removerNoFimDoCiclo = true` mantendo o acesso até o fim do período já pago.
   - Reajustes de preço no catálogo preservam o valor contratado dos assinantes atuais (*grandfathering*).
2. **Tolerância (`EM_TOLERANCIA`) e Congelamento Suave (CFN/LGPD)**:
   - Vencimento em atraso entra em `EM_TOLERANCIA` (padrão `3 dias`) com alerta visual ao `ADMIN`, sem cortar recursos imediatamente.
   - Expirada a tolerância, a assinatura cai para `GRATUITO` **sem jamais apagar registros**:
     - Vínculos excedentes recebem `ClinicaUsuario.status = INATIVO` com `motivoInativacao = DOWNGRADE_PLANO` (o `Usuario` global, seus outros vínculos e todo o histórico de consultas/planos permanecem intactos).
     - O vínculo do proprietário (`Clinica.proprietarioUsuarioId`) **nunca** é inativado pelo downgrade; os demais são inativados do mais recente para o mais antigo até caber na cota.
     - Ao voltar a pagar, apenas vínculos com `motivoInativacao = DOWNGRADE_PLANO` são reativados automaticamente (respeitando a nova cota); inativações manuais (`MANUAL`) nunca são revertidas pelo sistema.
     - Templates, questionários e alimentos antigos continuam visíveis/usáveis, bloqueando apenas **novas criações** acima da cota gratuita.

## 4. Isolamento do Super Admin (`/backoffice`) e Fronteira LGPD
- **Segurança Separada**:
  - Credenciais do dono do SaaS ficam na tabela `SuperAdmin` (nunca em `Usuario` de clínica).
  - Rotas em `/api/backoffice/*` usam `superAdminMiddleware` validando `JWT_BACKOFFICE_SECRET` e claim `aud: 'backoffice'`.
  - Toda ação administrativa gera registro obrigatório em `BackofficeAuditLog`.
  - No frontend (`apps/web`), as telas `/backoffice/*` devem usar `React.lazy` e store de sessão separada (`backofficeAuthStore`).
- **Proibição LGPD / CFN**:
  - Endpoints de `/api/backoffice/*` **JAMAIS** podem retornar dados clínicos nominais de pacientes (`Paciente` individual, `EvolucaoClinica`, `Medida`, `SolicitacaoExame`, `PlanoAlimentar` de paciente ou `Avaliacao`). Retorne exclusivamente contadores agregados (`_count`) e dados cadastrais/financeiros da clínica.
  - Como `Paciente` é identidade global, contadores por clínica usam `ClinicaPaciente` (`_count` de vínculos da clínica); o backoffice nunca cruza nem expõe em quais clínicas um paciente específico está vinculado.
  - Suspensão pelo Super Admin: clínica inteira via `Clinica.ativa = false`; pessoa em uma clínica via `ClinicaUsuario.status = INATIVO` (`motivoInativacao = MANUAL`). Não existe bloqueio global de `Usuario`.

# Regra 05 — Motor de Planos (Entitlements), Add-ons e Painel do Operador da Plataforma

> [!NOTE]
> Esta regra descreve o **destino** do produto (Fases 0.3 a 4 de `plan/ordem-de-guerra-nutrisaas.md`). O que ainda não existe no código está marcado com a fase que o entrega. Para o comportamento **atual** de perfis e permissões, a fonte é a regra 02 e o `AGENTS.md`.

## 0. Glossário (obrigatório)
- **Assinatura** = relação comercial da clínica com o NutriSaaS: plano, add-ons, faturas (`AssinaturaClinica`, `AssinaturaAdicional`, `StatusAssinatura`, módulo `apps/api/src/modules/assinaturas/`).
- **Aceite de termo** = decisão do paciente sobre o termo de compartilhamento de histórico. Chama-se **`AceiteTermo`/`StatusAceiteTermo`** (tabela `aceites_termos`). **Nunca** use "assinatura" para termos em código novo.
- **Proprietário** (`PROPRIETARIO`, Fase 0.3a) = dono e responsável financeiro de **uma clínica**.
- **Operador da Plataforma** (`OperadorPlataforma`, Fase 3) = dono/equipe do **SaaS**, fora de qualquer clínica (antigo "Super Admin").

## 1. Motor de *Entitlements* (Proibido `if (plano === 'PRO')`)
- O código de aplicação **jamais** verifica nomes ou códigos de planos (`if (clinica.plano === 'GRATUITO')`).
- Todo controle comercial é resolvido em um objeto efetivo `LimitesClinica` (`Plano + Add-ons Ativos + Cortesias`), cacheado no Redis (`entitlements:${clinicaId}`):
  1. **Feature Flag (`boolean`)**: verificada nas rotas via `featureGuard('chave')` → HTTP `402` com `codigo: 'FEATURE_LOCKED'`. Vai depois do `authMiddleware` **e dos guards de perfil** (`roleGuard`/`clinicalGuard`): quem não pode usar a rota em plano nenhum recebe `403`, não o `402` do modal de upgrade.
  2. **Quota (`number | null`, onde `null` = ilimitado)**: verificada nos Services via `assertQuota(tx, clinicaId, 'chave', incremento = 1)` → HTTP `402` com `codigo: 'QUOTA_EXCEEDED'` quando `uso + incremento > limite`. **Toda criação com cota roda em `comTravaDaClinica(clinicaId, async (tx) => …)`** (`vinculos.service.ts`, SAASN-219) e chama `assertQuota(tx, …)` **antes de gravar**: o wrapper abre a transação e trava a linha da clínica (`FOR NO KEY UPDATE`) como primeira instrução, e o `assertQuota` só aceita o tipo `TransacaoTravada` que ele entrega (o `prisma` global ou o `tx` de um `$transaction` comum não compilam). **A gravação usa o mesmo `tx` do callback** (nunca o `prisma` global nem outra transação), e o `comTravaDaClinica` **nunca roda dentro de outra transação** (abriria outra conexão e soltaria a trava antes da gravação de fora). Proibido cast para contornar o tipo (`as never`, `as TransacaoTravada`) e chamar `registrarClinicaTravada` fora do wrapper e dos specs (helper `comoTransacaoTravada(mock, clinicaId)`). Em runtime (SAASN-225): clínica inexistente responde `404` sem rodar o callback; o `assertQuota` e o `lerEntitlementsNaTransacao` conferem que o `clinicaId` é o mesmo que o `tx` travou (outro id, ou `tx` que não veio do wrapper, é erro interno); a transação tem prazo explícito (`PRAZO_TRANSACAO_TRAVADA`) e o `P2028` de quem estourar responde `503`. A trava **lê os limites pela própria transação, depois da trava e sem cache** (`lerEntitlementsNaTransacao`; um cálculo antigo gravado no cache depois de uma invalidação reabriria a brecha do downgrade) e conta o uso pelo contador único `contarUso` do módulo `assinaturas` (o chamador não passa o total). O cache serve só às leituras (`featureGuard`, tela de limites).
- **Add-ons valem em cima de qualquer plano**, inclusive o Gratuito.
- **Motor (SAASN-207)**: `calcularEntitlements` (função pura em `assinaturas/domain/calcular-entitlements.ts`) é o único lugar que decide qual plano vale; `obterEntitlements(clinicaId)` (`assinaturas/infra/entitlements.service.ts`) lê o banco filtrando por `clinicaId` **da sessão**, valida os JSONs com os schemas de `@nutricao/shared` e guarda o resultado no Redis por até 300s (menos, se uma cortesia vencer antes).
  - **O `status` manda na base**: `GRATUITO` → plano GRATUITO do catálogo, mesmo que o `planoId` aponte para outro; os demais status → plano contratado. A coerência entre `status` e `planoId` é do service que troca de plano (F3.4).
  - **Falha fechada, por chave**: os JSONs são validados chave por chave; a chave inválida ou ausente é logada e só ela cai no Gratuito (valor do plano GRATUITO do catálogo → `COTAS_GRATUITAS` / `false`); chave desconhecida (de uma migration mais nova) é ignorada. Adicional com efeito inválido é ignorado; clínica sem assinatura responde como Gratuito. O cache lido do Redis é validado com o formato exato de `LimitesClinica`; fora dele, vale como *miss*.
  - **`invalidarEntitlements(clinicaId)` é obrigatório depois de toda escrita** em assinatura, adicional ou cortesia (depois do commit da transação). A clínica recém-criada dispensa: ainda não há cache para ela.
- **Cortesias** (`CortesiaClinica`): **substituem** o valor do plano por chave (a mais recente vence: `criadoEm`, desempate pelo `id`); `validoAte` com data ou nulo (indeterminada, até o operador remover). **Os adicionais pagos somam por cima da cortesia** (decisão do PR #48): plano 2 + cortesia 4 + pacote pago +5 → 9; adicional ilimitado ou recurso liberado pago continuam valendo mesmo com cortesia na mesma chave. Uma cortesia nunca tira o que a clínica paga.
- **Nome do módulo**: `apps/api/src/modules/assinaturas/` (o diretório `modulos/` já pertence às seções de questionários).
- **Frontend**: componentes consultam limites e uso via `useEntitlements()` e disparam o modal de upgrade ao receber `402`.

## 2. Planos e Add-ons
- Planos: **`GRATUITO`** (R$ 0), **`PLUS`** (R$ 39,90) e **`PRO`** (R$ 109,90, âncora de preço). Valores de cada chave na seção 1.2 do plano; eles vivem no catálogo (`Plano.cotasJson`/`recursosJson`), nunca no código.
- **Sempre livres e ilimitados**: modo `AUTONOMO`/`CLINICA`, pacientes, agendamentos, evoluções, medidas, planos alimentares de pacientes, exames, convênios/TISS e o **compartilhamento de histórico entre clínicas** (termo, leitura compartilhada, e-mails de consentimento).
- **Chaves controladas**:
  - `max_profissionais_clinicos`, `max_secretarias` (assentos; pacotes multiplicáveis de +5)
  - `max_templates_plano` (`isTemplate = true`), `max_questionarios` (ativos, inclusive o padrão do onboarding: o Gratuito tem 2, o padrão + 1 próprio), `max_alimentos_custom` (`clinicaId != null` e `ativo = true` **ou ainda em uso** em algum plano ou modelo: o alimento excluído em uso é só ocultado e continua ocupando a vaga até sair do último plano, SAASN-240. Vale também para o plano de paciente com vínculo `INATIVO` ou ficha anonimizada: a contagem não desconta esses planos, porque isso permitiria liberar vaga inativando o paciente. Nesse caso a vaga volta de dois jeitos: o paciente é vinculado de novo e o plano é editado ou apagado, ou o `PROPRIETARIO`/`ADMIN` libera a vaga depois de 30 dias de paciente inativo, na hora se a ficha foi anonimizada, e o alimento vira item livre nesses planos, SAASN-241, regra 02 §4.1.7)
  - `relatorios_completos` (sem ela: últimos 30 dias, sem impressão/exportação)
  - Uma feature por módulo futuro (logo, envio de medidas, chatbot)
- **Add-ons** ficam com `ativo = false` até existir gateway (Fase 4). Plus e Pro são vendidos manualmente ("Contratar" abre o WhatsApp comercial) até lá.
- Ao mudar de plano, add-ons que o plano novo já inclui são removidos automaticamente; pacotes de assento continuam somando. *Teto Inteligente*: quando a soma dos add-ons chega ao preço do plano seguinte, a tela sugere a troca.
- **Contagem de assentos (identidades globais)**:
  - Assento = **vínculo `ClinicaUsuario` com `status = ATIVO` na clínica** — nunca o `Usuario` global. Um mesmo usuário em duas clínicas ocupa um assento em cada.
    - `max_profissionais_clinicos` → `count(ClinicaUsuario { clinicaId, status: ATIVO, perfil: { in: [PROPRIETARIO, ADMIN, NUTRICIONISTA] } })` (o proprietário é clínico e ocupa assento).
    - `max_secretarias` → `count(ClinicaUsuario { clinicaId, status: ATIVO, perfil: SECRETARIA })`.
  - `assertQuota` é obrigatório (dentro de `comTravaDaClinica`) em **toda transição que ocupa assento**: criar vínculo, **reativar** vínculo `INATIVO → ATIVO` e **trocar de perfil entre categorias** (ex.: `SECRETARIA → NUTRICIONISTA`).

## 3. Proprietário da Clínica (Fase 0.3a)
- Perfil `PROPRIETARIO` no vínculo `ClinicaUsuario`; **exatamente um por clínica** (índice único parcial) e **sempre ATIVO**. Não existe coluna `Clinica.proprietarioUsuarioId`.
- Pode tudo dentro da clínica. Exclusivo dele: dados e modo da clínica, plano/add-ons/faturas (`/assinaturas` financeiro), transferência de propriedade e gestão de `ADMIN`s. O `ADMIN` é gestor operacional (matriz completa na seção 2.2 do plano e, após a 0.3a.2, na regra 02).
- No modo `AUTONOMO`, o único vínculo é o do proprietário; trocar de modo não altera o perfil dele.
- **Ninguém** (outro perfil, job de downgrade, período de adaptação) inativa, exclui ou troca o perfil do proprietário. Ele só deixa de ser proprietário por **transferência**: feita por ele mesmo (para um `ADMIN`/`NUTRICIONISTA` ATIVO da clínica) ou por um Operador da Plataforma (com `BackofficeAuditLog`); o antigo dono vira `ADMIN`.
- Destinatário das faturas, dos avisos de `EM_TOLERANCIA` e do período de adaptação.

## 4. Cobrança, Downgrade Suave e Período de Adaptação
1. **Fatura mensal única e `PaymentProvider` desacoplado**: plano + add-ons consolidados em uma fatura (`Fatura` + `FaturaItem`); adição no meio do ciclo cobra *pro-rata*; remoção agenda `removerNoFimDoCiclo = true`. Reajustes de catálogo preservam o valor contratado (*grandfathering*). Gateway decidido no spike SAASN-198.
2. **Downgrade suave — redução causada pela clínica** (cancelou ou não pagou): vencimento em atraso entra em `EM_TOLERANCIA` por 3 dias; depois (ou no fim do ciclo de um cancelamento) a assinatura cai para `GRATUITO` **sem apagar registros**:
   - Vínculos excedentes recebem `ClinicaUsuario.status = INATIVO` com `motivoInativacao = DOWNGRADE_PLANO`, do mais recente para o mais antigo, **nunca o proprietário**. Identidade global, outros vínculos e histórico intactos.
   - Ao voltar a pagar, só vínculos `DOWNGRADE_PLANO` são reativados automaticamente (respeitando a cota); inativações `MANUAL` nunca são revertidas pelo sistema.
   - Templates, questionários e alimentos antigos continuam visíveis/usáveis; só **novas criações** acima da cota são bloqueadas.
   - Não há prazo extra para quem cancela (fecha a brecha "assina, adiciona equipe, cancela e continua usando").
3. **Período de adaptação — redução que a clínica não causou** (limite de plano reduzido pelo operador; cortesia vencida ou removida): **60 dias**, com e-mail ao proprietário no início e a 30, 7 e 1 dia do fim; nada novo acima da cota durante o prazo; o proprietário pode escolher quem sai; no fim, o downgrade suave inativa só os **assentos** excedentes.

## 5. Painel do Operador da Plataforma (`/backoffice`, Fase 3) e Fronteira LGPD
- **Segurança separada**:
  - Credenciais na tabela `OperadorPlataforma` (nunca em `Usuario` de clínica). Pode haver vários operadores, cada um com login próprio e os mesmos poderes por enquanto.
  - Rotas em `/api/backoffice/*` usam `operadorMiddleware` validando `JWT_BACKOFFICE_SECRET` e as claims `aud: 'backoffice'` e `typ: 'operador'`. A única exceção é o login (`POST /api/backoffice/auth/login`), público e com limiter próprio.
  - O token do operador **não tem refresh** nem logout no servidor: dura `JWT_BACKOFFICE_EXPIRES_IN` (8h) e sair é descartá-lo no cliente. O token leva a `OperadorPlataforma.versaoSessao`, que sobe ao trocar a senha e ao desativar. O `operadorMiddleware` relê `ativo` e a versão a cada requisição: as duas ações pelo CLI cortam o acesso na hora, e o token antigo não volta a valer ao reativar.
  - Toda ação administrativa gera registro obrigatório em `BackofficeAuditLog` (`operadorId`), por `registrarAuditoria(tx, ...)` (`modules/backoffice/infra/auditoria.ts`) com o **mesmo `tx`** da mudança. A ação entra em `ACOES_BACKOFFICE`. O helper retira dos `detalhes` toda chave com "senha", "token" ou "hash" no nome; dado clínico nominal nunca é passado a ele.
  - No frontend, as telas `/backoffice/*` usam `React.lazy` e store de sessão separada (`backofficeAuthStore`).
- **Proibição LGPD / CFN**:
  - Endpoints de `/api/backoffice/*` **JAMAIS** retornam dados clínicos nominais (`Paciente` individual, `EvolucaoClinica`, `Medida`, `SolicitacaoExame`, `PlanoAlimentar` de paciente, `Avaliacao`) nem termos/aceites nominais. Só contadores agregados (`_count`) e dados cadastrais/financeiros da clínica.
  - Contadores de pacientes usam `ClinicaPaciente`; o painel nunca cruza nem expõe em quais clínicas um paciente está vinculado.
  - Suspensão: clínica inteira via `Clinica.ativa = false`; pessoa em uma clínica via `ClinicaUsuario.status = INATIVO` (`motivoInativacao = MANUAL`, nunca o proprietário — para tirá-lo, transfira antes). Não existe bloqueio global de `Usuario`.
- **Troca de plano e adicionais (SAASN-247)**: `PUT /api/backoffice/clinicas/:clinicaId/assinatura` recebe o estado final desejado e o `atualizadoEm` lido no `GET` (velho → `409`). O status é derivado (`derivarStatus`): Gratuito sem adicional → `GRATUITO`, com `planoId` do Gratuito, preço 0 e cobrança nula; o resto → `ATIVA`, também para quem estava em `EM_TOLERANCIA` ou `CANCELAMENTO_AGENDADO`. Plano pago a R$ 0 e preço no Gratuito respondem `422`: de graça é cortesia. O ciclo (`calcularCiclo`) vai de um dia de vencimento ao seguinte, à meia-noite de Brasília. As regras puras ficam em `assinaturas/domain/compor-assinatura.ts`, e a Fase 4 as reusa.
- **Catálogo editável**: planos, add-ons e pacotes de assento são criados e editados pelo operador, com *grandfathering*.

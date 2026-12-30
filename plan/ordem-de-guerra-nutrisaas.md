# NutriSaaS — Ordem de Guerra, Arquitetura Modular e Esteira de IA

Este documento consolida as decisões estratégicas, de produto, segurança e arquitetura para transformar o **NutriSaaS** em um SaaS modular escalável, com uma linha de produção de tarefas determinística para agentes de IA (**Antigravity** e **Claude Code**) integrada ao **DockNotes**.

> [!NOTE]
> **Última sincronização: 2026-12-21** — status da Fase 0 à Fase 2 conferido com os PRs mergeados até o #59 e com o board (Fase 0.3 quase toda e Fase 1 entregues; F2.1 e F2.2 entregues; decisão do F2.3 sem `featureGuard`). Antes: interrogatório de atualização do plano em 2026-12-07 (perfil `PROPRIETARIO`, planos Gratuito/Plus/Pro, Operador da Plataforma, renome `AceiteTermo` e período de adaptação) e, em 2026-12-09, a linha de pacientes da matriz de permissões. As tasks atômicas (1 PR cada) estão em **`plan/backlog-fases-1-a-4.md`**. Para conferir se este plano ficou para trás em relação às regras, aos PRs e ao board, use a skill `sincronizar-plano`.

---

## 1. Estratégia de Produto e Preços

### 1.1. Vitrine: Gratuito, Plus e Pro
A vitrine tem **3 planos** e o **Pro é a âncora de preço** (o antigo VIP saiu):

| Plano | Código | Preço/mês | Para quem |
| :--- | :--- | :--- | :--- |
| **Gratuito** | `GRATUITO` | R$ 0,00 | Toda a operação essencial do consultório, sem travar atendimento. |
| **Plus** | `PLUS` | R$ 39,90 | Nutricionista autônomo produtivo: libera toda a produtividade. |
| **Pro** | `PRO` | R$ 109,90 | Clínica com equipe: mais assentos, todos os módulos e suporte prioritário. |

- **Add-ons valem em cima de qualquer plano**, inclusive o Gratuito: o usuário gratuito vai adicionando aos poucos só o que quer e paga por isso.
- **Teto Inteligente**: quando a soma dos add-ons chega ao preço do plano seguinte, a tela sugere a troca de plano.
- **Add-on redundante**: ao mudar de plano, os add-ons que o plano novo já inclui são removidos automaticamente e saem da cobrança. Pacotes de assento continuam somando.
- **Sem trial** por enquanto (o Gratuito cumpre esse papel). Revisitar depois da decisão do gateway.
- **Venda antes do gateway**: Plus e Pro ficam ativos na vitrine; o botão "Contratar" abre o WhatsApp comercial e a ativação é manual (migration/banco até a Fase 3, painel do operador depois). Os **add-ons ficam desativados** (`ativo = false`) até existir gateway (Fase 4).

### 1.2. O Que Cada Plano Inclui

| Limite / recurso | Chave técnica | Gratuito | Plus | Pro |
| :--- | :--- | :---: | :---: | :---: |
| Profissionais clínicos (vínculos ATIVOS `PROPRIETARIO` + `ADMIN` + `NUTRICIONISTA`) | `max_profissionais_clinicos` | 1 | 1 | 5 |
| Secretárias (vínculos ATIVOS `SECRETARIA`) | `max_secretarias` | 1 | 1 | 3 |
| Templates de plano alimentar (`isTemplate`) | `max_templates_plano` | 2 | ilimitado | ilimitado |
| Questionários ativos (o padrão do onboarding conta: o padrão + 1 próprio no Gratuito) | `max_questionarios` | 2 | ilimitado | ilimitado |
| Alimentos próprios (TACO sempre livre) | `max_alimentos_custom` | 10 | ilimitado | ilimitado |
| Relatórios gerenciais completos e impressão | `relatorios_completos` | últimos 30 dias | ✅ | ✅ |
| Módulos futuros (`SAASN-36` logo, `SAASN-163` envio de medidas, chatbot) | uma chave de recurso por módulo | ❌ | ❌ | ✅ |
| Suporte prioritário no WhatsApp | — (operacional) | ❌ | ❌ | ✅ |

**Sempre livres e ilimitados, em qualquer plano**: escolha do modo `AUTONOMO`/`CLINICA`, pacientes, consultas/agendamentos, evoluções, medidas, planos alimentares de pacientes, exames, convênios/TISS e o **compartilhamento de histórico entre clínicas** (solicitação do termo, leitura do histórico compartilhado e e-mails de consentimento). O uso do provedor de e-mail (Resend) só é acompanhado no painel do operador.

### 1.3. Add-ons Disponíveis por Plano

| Add-on | Tipo técnico | Gratuito | Plus | Pro |
| :--- | :--- | :---: | :---: | :---: |
| Pacote de profissionais (+5, multiplicável) | `PACOTE_COTA` (`max_profissionais_clinicos`) | compra | compra | compra |
| Pacote de secretárias (+5, multiplicável) | `PACOTE_COTA` (`max_secretarias`) | compra | compra | compra |
| Templates ilimitados | `COTA_ILIMITADA` (`max_templates_plano`) | compra | incluído | incluído |
| Questionários ilimitados | `COTA_ILIMITADA` (`max_questionarios`) | compra | incluído | incluído |
| Alimentos ilimitados | `COTA_ILIMITADA` (`max_alimentos_custom`) | compra | incluído | incluído |
| Relatórios completos | `LIBERA_RECURSO` (`relatorios_completos`) | compra | incluído | incluído |
| Cada módulo futuro | `LIBERA_RECURSO` | compra | compra | incluído |

> [!WARNING]
> **Decisão futura — ATENÇÃO**: o padrão hoje é o pacote de **+5** assentos. A intenção é que o proprietário possa adicionar **a quantidade exata** que quiser, com preço por unidade e **desconto por volume** (ex.: +1 nutricionista R$ 5,00; pacote com +5 por R$ 15,00), e que esses pacotes sejam **criados e editados pelo Operador da Plataforma no painel `/backoffice`**. O modelo de dados já guarda `quantidade` e preço unitário contratado em `AssinaturaAdicional`, para que a mudança não exija refazer o banco. Decidir antes da Fase 4 (gateway), junto com o preço de cada add-on.

---

## 2. Perfis e Permissões

### 2.1. Perfis dentro da Clínica (`ClinicaUsuario.perfil`)

| Perfil | Papel |
| :--- | :--- |
| `PROPRIETARIO` | Dono e responsável financeiro da clínica. Pode tudo dentro da clínica dele. É profissional clínico e ocupa 1 assento de `max_profissionais_clinicos`. |
| `ADMIN` | Gestor operacional delegado pelo proprietário. Acesso clínico completo. |
| `NUTRICIONISTA` | Profissional clínico. |
| `SECRETARIA` | Recepção/administrativo. Sem acesso clínico. |

### 2.2. Matriz de Permissões (modo `CLINICA`)

| Ação | PROPRIETARIO | ADMIN | NUTRICIONISTA | SECRETARIA |
| :--- | :---: | :---: | :---: | :---: |
| Editar dados da clínica (`PUT /clinica`) | ✅ | ❌ | ❌ | ❌ |
| Trocar o modo CLINICA/AUTONOMO (`PUT /clinica/tipo`) | ✅ | ❌ | ❌ | ❌ |
| Plano, add-ons e faturas contratados (`GET /assinaturas/minha-assinatura` e o resto da parte financeira de `/assinaturas`) | ✅ | ❌ | ❌ | ❌ |
| Ver limites e uso (`GET /assinaturas/meus-limites`) | ✅ | ✅ | ✅ | ✅ |
| Ver a vitrine de planos e add-ons, com o preço de tabela (`GET /assinaturas/catalogo`) | ✅ | ✅ | ✅ | ✅ |
| Transferir a propriedade | ✅ | ❌ | ❌ | ❌ |
| Conceder/retirar o perfil `ADMIN`; editar ou excluir um ADMIN | ✅ | ❌ | ❌ | ❌ |
| Criar/editar/excluir NUTRICIONISTA | ✅ | ✅ | ❌ | ❌ |
| Criar/editar SECRETARIA | ✅ | ✅ | ❌ | ✅ |
| Excluir SECRETARIA | ✅ | ✅ | ❌ | ❌ |
| Convênios: criar, editar, excluir | ✅ | ✅ | ❌ | ❌ (só leitura) |
| Catálogos clínicos (alimentos, exames base, questionários) | ✅ | ✅ | ✅ | ❌ (exames base: só leitura) |
| Excluir exame base (exceção, SAASN-216) | ✅ | ✅ | ❌ | ❌ |
| Dados clínicos (`clinicalGuard`) | ✅ | ✅ | ✅ | ❌ |
| Pacientes: cadastrar e editar a ficha | ✅ | ✅ | ✅ | ✅ |
| Pacientes: excluir (encerrar o vínculo) e anonimizar a ficha (LGPD) | ✅ | ✅ | ❌ | ❌ |
| Alimentos: ver e liberar vagas presas em planos de pacientes inativos | ✅ | ✅ | ❌ | ❌ |

- **Ninguém** mexe no vínculo do proprietário (inativar, excluir, trocar perfil). Ele mesmo só edita os próprios dados pessoais; o perfil só muda por **transferência**.
- A regra da `SECRETARIA` não muda (SAASN-175): só cria e edita usuários `SECRETARIA`, nunca concede perfil clínico nem edita um usuário clínico.

### 2.3. Regras do Proprietário
1. **Exatamente um por clínica**: garantido por índice único parcial no banco (`clinica_usuario (clinica_id) WHERE perfil = 'PROPRIETARIO'`). Sócios entram como `ADMIN`.
2. **Sempre ATIVO**: o vínculo do proprietário nunca é inativado — nem manualmente, nem pelo downgrade de plano, nem pelo período de adaptação.
3. **Modo `AUTONOMO`**: o único vínculo ativo é o do proprietário. Trocar de modo **não altera o perfil** dele; voltar para `AUTONOMO` exige que o único vínculo ativo restante seja o do proprietário.
4. **Transferência**: feita pelo **próprio proprietário** (para alguém com vínculo ATIVO na clínica) ou por um **Operador da Plataforma** (casos de suporte: dono que saiu, faleceu ou perdeu o acesso), sempre em `$transaction` com a clínica bloqueada e, no caso do operador, com registro no `BackofficeAuditLog`. Quem recebe vira `PROPRIETARIO`; o antigo dono vira `ADMIN`.
5. **Fim da regra do "último ADMIN"**: como toda clínica sempre tem o proprietário, as travas "não rebaixar/excluir o último ADMIN" e "não excluir o único usuário" deixam de existir. A clínica pode ficar sem nenhum `ADMIN`. O **SAASN-197** (corrida na exclusão do último ADMIN) foi substituído pela Fase 0.3a.
6. **Criar nova clínica**: um usuário que já tem conta pode criar uma clínica nova pela tela de seleção de clínica; ele vira `PROPRIETARIO` dela e a clínica nasce no Gratuito. Sem limite de clínicas por pessoa por enquanto (o painel do operador acompanha abusos).

### 2.4. Operador da Plataforma (antigo "Super Admin")
- É o **dono do SaaS e a equipe dele** (Jeffson, Talles, Kevin), fora de qualquer clínica. Não confundir com o `PROPRIETARIO` (que manda só na própria clínica).
- Tabela própria `OperadorPlataforma`, painel `/backoffice`, JWT dedicado (`aud: 'backoffice'`).
- Pode haver **vários operadores**, cada um com o próprio login e todas as ações registradas no `BackofficeAuditLog` em nome de quem fez. Por enquanto todos têm os mesmos poderes (níveis de acesso entre operadores ficam para depois).

### 2.5. Glossário
- **Assinatura** = relação comercial da clínica com o NutriSaaS (plano, add-ons, faturas): `AssinaturaClinica`, `AssinaturaAdicional`, `StatusAssinatura`, módulo `assinaturas`.
- **Aceite de termo** = decisão do paciente sobre o termo de compartilhamento de histórico: `AceiteTermo`, `StatusAceiteTermo`, tabela `aceites_termos` (renomeados de `AssinaturaTermo`/`StatusAssinaturaTermo` na Fase 0.3b, PR #43). **Nunca** use "assinatura" para termos.
- **Proprietário** = dono de uma clínica. **Operador da Plataforma** = dono/equipe do SaaS.

---

## 3. Arquitetura Técnica

### 3.1. Motor de *Entitlements* (sem `if (plano === 'PRO')` espalhado)
O código de negócio **nunca** consulta o nome do plano; ele consulta o objeto calculado `LimitesClinica` (cacheado no Redis em `entitlements:${clinicaId}` e invalidado em mudanças de assinatura/cortesia):

```mermaid
flowchart LR
    P["Plano Base (Gratuito / Plus / Pro)"] --> E["Motor de Entitlements"]
    A["Add-ons Ativos (AssinaturaAdicional)"] --> E
    O["Cortesias (CortesiaClinica)"] --> E
    E --> FG["featureGuard('chave') nas Routes"]
    E --> AQ["assertQuota(tx, clinicaId, 'chave') nos Services"]
    E --> HOOK["useEntitlements() no React"]
```

- Módulo em `apps/api/src/modules/assinaturas/` (o nome `modulos` já pertence às seções de questionários).
- `featureGuard(chave)` em `apps/api/src/shared/middlewares/featureGuard.ts`: responde `402` com `codigo: 'FEATURE_LOCKED'`.
- `assertQuota(tx, clinicaId, chave, incremento = 1)` dentro de `comTravaDaClinica` nos `*.service.ts` (a transação que já trava a linha da clínica; SAASN-219), conta o uso atual pelo contador único do módulo `assinaturas` e responde `402` com `codigo: 'QUOTA_EXCEEDED'` quando `uso + incremento > limite`.
- **Cortesias** (`CortesiaClinica`): concedidas pelo Operador da Plataforma, em cada chave vale o **maior** entre o plano e a cortesia mais recente (ex.: plano dá 2 templates e a cortesia dá 10 → 10; plano dá 5 e a cortesia dá 4 → 5; decisão de 2026-12-28, SAASN-248). Os add-ons pagos somam por cima da cortesia: ela nunca tira o que a clínica paga (PR #48). Têm `validoAte` com data ou **nulo = indeterminada** (vale até o operador remover).

### 3.2. Assinatura, Cobrança e Downgrade Suave

```mermaid
stateDiagram-v2
    [*] --> GRATUITO: Onboarding da clínica
    GRATUITO --> ATIVA: Contrata Plus/Pro ou add-ons
    ATIVA --> ATIVA: Renovação mensal consolidada / adição pro-rata
    ATIVA --> EM_TOLERANCIA: Vencimento não pago (3 dias)
    EM_TOLERANCIA --> ATIVA: Pagamento compensado no prazo
    EM_TOLERANCIA --> GRATUITO: Fim da tolerância -> downgrade suave
    ATIVA --> CANCELAMENTO_AGENDADO: Remove plano/add-on (mantém até o fim do ciclo)
    CANCELAMENTO_AGENDADO --> GRATUITO: Fim do ciclo pago -> downgrade suave
```

1. **Fatura única mensal consolidada** (`Fatura` + `FaturaItem`): plano + todos os add-ons da clínica, para não perder margem com taxas por transação em itens baratos.
2. **Meio do ciclo**: adicionar add-on cobra o *pro-rata* dos dias restantes; remover marca `removerNoFimDoCiclo = true` e mantém o benefício até o fim do período pago.
3. **Downgrade suave** (redução **causada pela clínica**: cancelou ou não pagou): ao cair para o Gratuito, os vínculos que passam da cota recebem `ClinicaUsuario.status = INATIVO` com `motivoInativacao = DOWNGRADE_PLANO`, do mais recente para o mais antigo, **nunca o proprietário**. O `Usuario` global, os vínculos em outras clínicas e 100% do histórico ficam intactos. Templates, questionários e alimentos já criados continuam utilizáveis; só **novas criações** acima da cota são bloqueadas. Ao voltar a pagar, só os vínculos `DOWNGRADE_PLANO` são reativados automaticamente. Isso fecha a brecha "assina, adiciona profissionais, cancela e continua usando": não há prazo extra para quem cancela.
4. **Gateway desacoplado (`PaymentProvider`)**: Asaas ou Stripe, decidido no spike **SAASN-198**; a Fase 4 só começa depois dele.
5. **Grandfathering de preço**: editar o preço de um plano ou add-on afeta só contratações novas; assinaturas existentes preservam `precoContratadoCentavos` / `precoUnitarioContratadoCentavos`.

### 3.3. Período de Adaptação (redução que a clínica **não** causou)
Vale quando um limite **diminui** para uma clínica que já o ultrapassa por decisão da plataforma: o operador reduziu o limite de um plano, ou uma **cortesia venceu ou foi removida**.
1. A clínica ganha **60 dias**.
2. O proprietário recebe e-mail no início e lembretes a **30, 7 e 1 dia** do fim.
3. Durante o prazo, tudo que já existe continua funcionando; nada novo pode ser criado acima da cota.
4. Antes do fim, o proprietário pode escolher quem sai (inativando manualmente).
5. No fim, o downgrade suave inativa só os **assentos** excedentes (do mais recente para o mais antigo, nunca o proprietário). Templates, questionários e alimentos continuam utilizáveis.

Como não há clínicas em produção, não existe transição para "clínicas antigas": o período de adaptação só é necessário quando o painel do operador (Fase 3) permitir reduzir limites e gerenciar cortesias.

### 3.4. Modelagem de Banco Prevista (`schema.prisma`)
- **Perfil**: `enum Perfil { PROPRIETARIO ADMIN NUTRICIONISTA SECRETARIA }` + índice único parcial de um proprietário por clínica (SQL na migration). A coluna `Clinica.proprietarioUsuarioId` **não** será criada (o proprietário vive no vínculo).
- **Renome (Fase 0.3b, ✅ feito no PR #43)**: `AssinaturaTermo` → `AceiteTermo` (tabela `assinaturas_termos` → `aceites_termos`), `StatusAssinaturaTermo` → `StatusAceiteTermo`, relações `assinaturasTermos`/`solicitacoesTermos` → `aceitesTermos`/`solicitacoesAceites`.
- **`ClinicaUsuario`**: `motivoInativacao MotivoInativacao?` (`MANUAL | DOWNGRADE_PLANO`) e `inativadoEm DateTime?`.
- **Assinatura/catálogo**:
  - `Plano` (`id`, `codigo`, `nome`, `descricao`, `precoCentavos`, `ordemExibicao`, `destaqueAncora`, `cotasJson`, `recursosJson`, `ativo`)
  - `Adicional` (`id`, `codigo`, `nome`, `descricao`, `precoCentavos`, `multiplicavel`, `efeitoJson`, `ativo`)
  - `AssinaturaClinica` (`id`, `clinicaId @unique`, `planoId`, `precoContratadoCentavos`, `status StatusAssinatura`, `diaVencimento`, `inicioCicloAtual`, `fimCicloAtual`, `toleranciaAte`, `gatewayProvedor`, `gatewayClienteId`, `gatewayAssinaturaId`)
  - `AssinaturaAdicional` (`id`, `assinaturaId`, `adicionalId`, `quantidade`, `precoUnitarioContratadoCentavos`, `removerNoFimDoCiclo`)
  - `CortesiaClinica` (`id`, `clinicaId`, `cotasJson`, `recursosJson`, `motivo`, `validoAte?`, `criadoPorOperadorId`)
  - `Fatura` e `FaturaItem`
- **Painel do operador (Fase 3)**: `OperadorPlataforma` (`id`, `nome`, `email @unique`, `senha`, `ativo`, `criadoEm`), `BackofficeAuditLog` (`id`, `operadorId`, `acao`, `alvoTipo`, `alvoId`, `detalhesJson`, `ip`, `criadoEm`) e o controle do período de adaptação (prazo e avisos enviados por clínica).

### 3.5. Painel do Operador (`/backoffice`) e Fronteira LGPD
- **Backend (`/api/backoffice/*`)**: módulo isolado em `apps/api/src/modules/backoffice/`, autenticado com `JWT_BACKOFFICE_SECRET` e claim `aud: 'backoffice'` (`operadorMiddleware`; tokens de `Usuario` são recusados). Toda mutação grava `BackofficeAuditLog`.
- **Frontend (`/backoffice/*`)**: rotas *lazy-loaded* em `apps/web`, com store de sessão (`backofficeAuthStore`) e cliente HTTP próprios.
- **LGPD/CFN**: só **contadores agregados** (`_count` de `ClinicaPaciente`, agendamentos, planos, templates, vínculos) e dados cadastrais/financeiros da clínica. **Jamais** prontuários, evoluções, medidas, exames, dietas nominais ou em quais clínicas um paciente está vinculado.
- **Catálogo editável**: planos e add-ons (inclusive os pacotes de assento) são criados e editados pelo operador, com *grandfathering*.

---

## 4. Engenharia de IA e Linha de Produção no DockNotes

### 4.1. Regras Obrigatórias para Agentes
Detalhadas em `.agents/rules/` (`01` a `05`) e no `AGENTS.md`:
1. **FKs secundárias do payload** com pertença comprovada à `clinicaId` (anti-IDOR).
2. **Matriz RBAC** explícita (regra 02; ganha o `PROPRIETARIO` na Fase 0.3a).
3. **Zod obrigatório** em toda rota `POST`/`PUT`/`PATCH` com payload.
4. **Checklist de cota/feature**: todo recurso novo declara se exige `featureGuard` ou `assertQuota`.
5. **Regras de histórico, concorrência (`FOR UPDATE` / `comTravaDaClinica`) e exclusão que preserva histórico** (regra 02).

### 4.2. Skills da Esteira (`.agents/skills/` ↔ `.claude/skills/`)

```mermaid
flowchart TD
    IDEA["Ideia / Épico no Chat"] --> S1["Skill: especificar-task"]
    S1 --> APPROVE["Revisão e Aprovação do Humano"]
    APPROVE --> S2["Skill: docknotes-board (MCP: create_work_item no Backlog)"]
    S2 --> BOARD["Sprint Ativa (card atribuído)"]
    BOARD --> S3["Skill: executar-task (Fazendo -> TDD -> pre-pr-check -> PR)"]
    S3 --> HUMAN_DONE["Humano revisa o PR e move o card para Concluído"]
    SYNC["Skill: sincronizar-plano"] -.->|"confere plano x regras x PRs x board"| IDEA
```

- `especificar-task`, `docknotes-board`, `executar-task`, `criar-modulo-api`, `criar-calculo-nutricional`, `padronizar-modulo`, `pre-pr-check`, `gerar-descricao-pr`.
- **`sincronizar-plano`** (nova): compara este plano e o backlog com as regras, o `AGENTS.md`, os PRs mergeados e o board, e lista o que ficou desatualizado.
- **`aplicar-entitlements`** (prevista, criada na **F1.6**): passo a passo para aplicar `assertQuota`/`featureGuard` num módulo, repetido em 4 módulos na Fase 2.

---

## 5. Ordem de Guerra (Sequência de Fases)

> [!IMPORTANT]
> No DockNotes existem o épico **`SAASN-84`** (*[F6] Planos de Assinatura + Pagamentos*) com `SAASN-85`, `SAASN-86` e `SAASN-87`, a fila de auditoria **`SAASN-170` a `SAASN-197`** e o spike **`SAASN-198`** (gateway). Reaproveite e refine esses cards em vez de duplicá-los. Os cards da Fase 0.3 e da Fase 1 são o `SAASN-200` a `SAASN-210`; os da Fase 2, o `SAASN-220` a `SAASN-224` (F2.1 a F2.4). Os das Fases 3 e 4 são criados quando a fase anterior terminar. O mapa task → card → PR está na seção 0.4 do backlog.

### Fase 0 — Blindagem de IA e Brechas de Segurança *(status em 2026-12-21)*
1. **Passo 0.1** ✅: rules, `AGENTS.md`, `CLAUDE.md`, `criar-modulo-api`, `pre-pr-check` e as skills `especificar-task`, `docknotes-board` e `executar-task` (PR #25).
2. **Passo 0.2** — cards `SAASN-170` a `SAASN-197`:
   - Mergeados: 183, 185, 186, 187 (PRs #20 a #23), 184 (#24), 196 (#26), 190 (#27) e 175 (#28). Resolvidos na develop pela triagem: 170–174, 176–182 e 189. Todos aguardam o humano mover para Concluído.
   - 188 (#33) e 195 (#35) mergeados e em Concluído.
   - **SAASN-197**: substituído pela Fase 0.3a (a regra do "último ADMIN" deixa de existir).
   - Infra antes de a develop ir para a `main`: `APP_WEB_URL`, `RESEND_API_KEY` e `EMAIL_REMETENTE` no back-prod; `TRUST_PROXY_HOPS=1` no back-stage.

### Fase 0.3 — Proprietário da Clínica e Renome `AceiteTermo`
1. ✅ **0.3a.1** (PR #37) Perfil `PROPRIETARIO` no schema (enum, índice único parcial, *backfill*), guards (`roleGuard` sempre deixa o proprietário passar; `clinicalGuard`; perfis de atendimento) e onboarding/troca de modo gravando o proprietário.
2. ✅ **0.3a.2** (PRs #38/#40) Nova matriz de permissões: ADMIN rebaixado a gestor operacional, proprietário intocável, fim da regra do último ADMIN (API + web) + regra 02 e `AGENTS.md`.
3. ✅ **0.3a.3** (PR #41) Transferência de propriedade pelo próprio proprietário (API + tela). Ajustes depois: SAASN-213 (#44) e SAASN-214 (#47).
4. ✅ **0.3b** (PR #43) Renome `AssinaturaTermo` → `AceiteTermo` (model, tabela, enum, relações, services, regras).
5. **0.3c** "Criar nova clínica" para quem já tem conta (tela de seleção de clínica). **Pendente**: SAASN-204 (Kevin).

### Fase 1 — Fundação do Motor de *Entitlements* (`SAASN-85` expandido)
**Pré-requisitos**: 0.3a.1 e 0.3b mergeados (a migration da F1.1 parte do schema com `PROPRIETARIO` e sem a palavra "assinatura" nos termos).
1. ✅ **F1.1** (PR #43) Schema (`Plano`, `Adicional`, `AssinaturaClinica`, `AssinaturaAdicional`, `CortesiaClinica`, `Fatura`, `FaturaItem`, `ClinicaUsuario.motivoInativacao`/`inativadoEm`) + catálogo inicial (Gratuito, Plus, Pro e add-ons desativados) inserido **pela migration** + chaves de cota/feature em `@nutricao/shared`.
2. ✅ **F1.2** (PR #45) *Backfill* da assinatura `GRATUITO` (só para o dev e o seed) + onboarding e "criar nova clínica" gravando a assinatura na mesma transação.
3. ✅ **F1.3** (PR #48) Motor puro `calcularEntitlements` (plano + add-ons + cortesias) + `obterEntitlements` com cache Redis e invalidação.
4. ✅ **F1.4** (PR #49, levado à develop pelo #52) `featureGuard`, `assertQuota` e contadores de uso únicos.
5. ✅ **F1.5** (PR #51, levado à develop pelo #52) `GET /api/assinaturas/meus-limites` (limite + uso, todos os perfis, sem dado financeiro) + hook `useEntitlements()`.
6. ✅ **F1.6** (PR #55) Skill `aplicar-entitlements` (espelhada em `.agents` e `.claude`).

> Depois da Fase 1, o SAASN-219 (PR #53) trocou a trava inline pelo wrapper `comTravaDaClinica` (tipo `TransacaoTravada`, `FOR NO KEY UPDATE`): toda checagem de cota roda dentro dele.

> A máquina de estados da cobrança (`EM_TOLERANCIA`, downgrade suave por cancelamento/inadimplência e reativação) fica na Fase 4 (F4.3). Na Fase 1 o motor só **lê** o status.

### Fase 2 — Travas nos Módulos e Vitrine (`SAASN-87`)
1. ✅ **F2.1** (SAASN-220, PR #54) Cota de assentos em `usuarios` (criação, reativação e troca de categoria de perfil).
2. ✅ **F2.2** Cotas de criação em `planos-alimentares` (templates) e `alimentos` (SAASN-221, PR #56) e em `questionarios` (SAASN-222, PR #59; nova versão não consome cota, mas o clone de questionário excluído consome).
3. **F2.3** (SAASN-223, Kevin) Relatórios limitados a 30 dias sem `relatorios_completos`, cortando o `dataInicio` na API com `periodoLimitado: true`. Decisão de 2026-12-17: **sem `featureGuard`** nesta fase, porque a impressão é `window.print()` no navegador e não há rota de exportação; o botão Imprimir é travado no web pela F2.4.
4. **F2.4** (SAASN-224, Kevin) Modal global de upgrade ao receber `402` e travas de criação e impressão no web. **A `develop` só vai para a `main` depois da F2.4**: até lá, telas como as de alimentos recebem o `402` sem aviso.
5. **F2.5** API de catálogo (todos os perfis) e de "Minha Assinatura" (só `PROPRIETARIO`).
6. **F2.6** Aba **Meu Plano & Assinatura** (só `PROPRIETARIO`): plano atual, uso das cotas, construtor de add-ons, *Teto Inteligente*; "Contratar" abre o WhatsApp comercial até a Fase 4.

### Fase 3 — Painel do Operador da Plataforma (`/backoffice`)
O operador não anonimiza fichas: o pedido de eliminação do titular é atendido pela própria clínica (SAASN-195, regra 02 §4.1.6).
1. **F3.1–F3.2** `OperadorPlataforma`, `BackofficeAuditLog`, bootstrap por CLI, `JWT_BACKOFFICE_SECRET` e `operadorMiddleware` (`aud: 'backoffice'`).
2. **F3.3** Clínicas e usuários (só contadores agregados, suspensão, transferência de propriedade com auditoria).
3. **F3.4** Assinaturas, catálogo (planos, add-ons e pacotes de assento editáveis) e cortesias com `validoAte` ou indeterminadas, com *grandfathering*.
4. **F3.5** Dashboard de métricas (MRR, clínicas por plano, uso do provedor de e-mail).
5. **F3.6–F3.7** Frontend `/backoffice/*` *lazy-loaded* com store e cliente HTTP próprios.
6. **F3.8** Período de adaptação de 60 dias (job diário, avisos ao proprietário e `aplicarDowngradeSuave` ao fim), disparado por redução de limite de plano ou fim/remoção de cortesia.

### Fase 4 — Gateway de Pagamento (`SAASN-86`), Analytics e Novos Add-ons
1. **F4.0** Spike Asaas × Stripe — **SAASN-198** (Talles). O SAASN-154 ("Criar planos no Stripe") fica bloqueado por ele.
2. **F4.1–F4.2** `PaymentProvider` com webhooks assinados e idempotentes, fatura mensal consolidada, *pro-rata*, remoção no fim do ciclo e remoção automática de add-on redundante na troca de plano.
3. **F4.3** Job diário de vencimentos (`ATIVA → EM_TOLERANCIA (3 dias) → GRATUITO` e `CANCELAMENTO_AGENDADO → GRATUITO`) usando o `aplicarDowngradeSuave` da F3.8, e reativação automática dos vínculos `DOWNGRADE_PLANO`.
4. **F4.4** Checkout, ativação dos add-ons (`ativo = true`) e histórico de faturas no web.
5. **F4.5–F4.6** Microsoft Clarity (modo *Strict* LGPD) e novos add-ons (`SAASN-36` Logo/Identidade, `SAASN-163` Envio de medidas, Chatbot).

---

## 6. Decisões em Aberto

| # | Decisão | Quando decidir |
| :--- | :--- | :--- |
| A1 | ⚠️ Add-on de assento por unidade com desconto por volume e pacotes editáveis no painel (seção 1.3) | Antes da Fase 4 |
| A2 | Preço de cada add-on | Antes da Fase 4 (até lá ficam desativados) |
| A3 | Gateway: Asaas ou Stripe | Spike SAASN-198 |
| A4 | Trial (o SAASN-86 citava 14 dias) | Depois do SAASN-198 |
| A5 | Níveis de acesso diferentes entre Operadores da Plataforma | Quando o time de operação crescer |
| A6 | Limite de clínicas criadas por pessoa | Se o painel do operador mostrar abuso |

---
name: aplicar-entitlements
description: >-
  Use this skill when a NutriSaaS change must respect the clinic's plan limits:
  applying assertQuota or featureGuard to a module (Fase 2: usuarios, planos
  alimentares, questionarios, alimentos, relatorios), adding a new quota or
  feature key to the catalog, or blocking a create button / handling the 402 on
  the web. Covers featureGuard vs assertQuota vs silent filter, comTravaDaClinica,
  which transitions consume quota, mandatory tests and what never to do.
---

# Skill: Aplicar Limites do Plano (`aplicar-entitlements`)

Passo a passo para ligar um módulo ao motor de limites (regra 05, `.agents/rules/05-saas-planos-e-backoffice.md`). Use junto com `criar-modulo-api` (rota/service) e `especificar-task` (card).

Tudo aqui foi escrito a partir do código da Fase 1 (SAASN-205 a 209, 219). Se um caminho ou nome abaixo não existir mais, o código vence: confira antes de seguir.

| Peça | Onde está |
| :--- | :--- |
| Chaves, `COTAS_GRATUITAS`, schemas dos JSONs | `packages/shared/src/constants/limites.ts` |
| Códigos `FEATURE_LOCKED` / `QUOTA_EXCEEDED` | `packages/shared/src/constants/erros.ts` (`CODIGOS_ERRO`) |
| Motor puro (plano + adicionais + cortesias) | `apps/api/src/modules/assinaturas/domain/calcular-entitlements.ts` |
| Leitura com cache / na transação / invalidação | `apps/api/src/modules/assinaturas/infra/entitlements.service.ts` |
| Trava de cota | `apps/api/src/modules/assinaturas/infra/assert-quota.ts` (`assertQuota`) |
| Contador único do uso | `apps/api/src/modules/assinaturas/infra/contadores-uso.ts` (`contarUso`) |
| Trava de recurso | `apps/api/src/shared/middlewares/featureGuard.ts` |
| Transação com a clínica travada | `apps/api/src/modules/vinculos/infra/vinculos.service.ts` (`comTravaDaClinica`, `TransacaoTravada`) |
| Limites e uso no front | `apps/web/src/hooks/useEntitlements.ts` (`GET /api/assinaturas/meus-limites`) |

---

## Passo 1 — Escolher o Tipo de Trava

Para cada operação do card, decida **uma** das três:

| Situação | Trava | Resposta |
| :--- | :--- | :--- |
| A rota inteira só existe para quem tem o recurso (ex.: impressão/exportação de relatório completo) | `featureGuard('<chave de CHAVES_RECURSO>')` na rota | `402 FEATURE_LOCKED` |
| A operação **cria ou passa a ocupar** um item contado por uma cota | `assertQuota(tx, clinicaId, '<chave de CHAVES_COTA>', incremento)` no service | `402 QUOTA_EXCEEDED` |
| Sem o recurso a tela continua funcionando, só com menos dados (ex.: relatórios limitados aos últimos 30 dias sem `relatorios_completos`) | Filtro no service, lendo `obterEntitlements(clinicaId).recursos[chave]` | `200` com o corte sinalizado (ex.: `periodoLimitado: true`), **sem erro** |

- Leitura, exclusão e edição que **não aumenta a contagem** de item que **já existe** nunca levam trava de plano. A edição que aumenta (ex.: trocar `SECRETARIA → NUTRICIONISTA`) é transição de cota: ver o Passo 3.1.
- Itens "sempre livres" da regra 05 §2 (pacientes, agendamentos, evoluções, medidas, planos de paciente, exames, convênios/TISS, compartilhamento de histórico) nunca levam trava.
- Não existe chave para o que você precisa? Vá ao Passo 5 antes.

---

## Passo 2 — `featureGuard` na Rota

```ts
// Rota ilustrativa: a exportação de relatórios chega na F2.3 (SAASN-223).
router.get(
  "/exportar",
  authMiddleware,
  roleGuard("ADMIN"),                       // 1º: quem nunca pode usar recebe 403
  featureGuard(CHAVES_RECURSO.RELATORIOS_COMPLETOS), // 2º: quem pode, mas sem o plano, recebe 402
  validateQuery(schema),
  controller.exportar,
);
```

- Sempre **depois** do `authMiddleware` e dos guards de perfil (`roleGuard`/`clinicalGuard`). Invertido, uma SECRETARIA veria o modal de upgrade numa tela que ela não pode usar em plano nenhum.
- Vale para todos os perfis e para o modo `AUTONOMO`: é limite comercial, não permissão. Não substitui guard de perfil.
- A clínica vem da sessão (`req.user.clinicaId`); o guard já faz isso, não passe nada do payload.
- Lê o cache (`obterEntitlements`). Recurso ausente = desligado (falha fechada).
- A rota continua declarada em `MATRIZ_ROTAS` (`apps/api/src/test/matriz-rotas.ts`) como qualquer outra; a matriz cobre só perfis. **Mas** o `route-authorization-matrix.spec.ts` roda o `featureGuard` de verdade com Redis e Prisma mockados: sem ajuste, ele falha antes do `next()` e todo perfil permitido sai com `500` em vez do status sentinela. A primeira rota com `featureGuard` (F2.3, SAASN-223) mocka nesse spec o `obterEntitlements` (`@/modules/assinaturas/infra/entitlements.service`) devolvendo todos os recursos ligados, para a matriz testar só os perfis. O `402` é testado no spec do guard e no spec da rota/service (Passo 6).

---

## Passo 3 — `assertQuota` no Service

### 3.1 Quais transições consomem cota
Toda operação que faz um item **passar a contar** em `contarUso`, não só o `create`:

| Chave | Conta (`contarUso`) | Transições que exigem `assertQuota` |
| :--- | :--- | :--- |
| `max_profissionais_clinicos` | `ClinicaUsuario` ATIVO com perfil `PROPRIETARIO`/`ADMIN`/`NUTRICIONISTA` | criar vínculo clínico; reativar vínculo `INATIVO → ATIVO` (qualquer `motivoInativacao`); trocar `SECRETARIA → ADMIN/NUTRICIONISTA` |
| `max_secretarias` | `ClinicaUsuario` ATIVO com perfil `SECRETARIA` | criar; reativar; trocar `ADMIN/NUTRICIONISTA → SECRETARIA` |
| `max_templates_plano` | `PlanoAlimentar` com `isTemplate = true` | criar plano com `isTemplate: true` (hoje a edição não troca `isTemplate`; se passar a trocar `false → true`, consome) |
| `max_questionarios` | `Questionario` com `ativo = true` | `criarQuestionario`; `criarQuestionarioDefault` (`POST /api/questionarios/default`, chamado pela tela de onboarding; o padrão ocupa a cota, Gratuito = 2): a função devolve o padrão existente quando ele já existe, então o `assertQuota` entra **só no caminho que cria** (nunca no seed); qualquer caminho que crie ou reative questionário ativo sem desativar outro, **inclusive a mutação estrutural de um questionário excluído com avaliações** (`resolverQuestionarioParaMutacaoEstrutural` não filtra `ativo` e o clone nasce ativo sem desativar nada: +1; bloqueie ou passe por `assertQuota`) |
| `max_alimentos_custom` | `Alimento` da clínica com `ativo = true` ou ainda em uso em plano ou modelo, mesmo oculto (SAASN-240; a TACO não conta) | criar; reativar `ativo: false → true`; ligar a um plano ou modelo um alimento oculto e sem uso (a API não permite: referência nova a alimento oculto vira item livre, SAASN-227) |

**Não** consomem: troca na mesma categoria (`ADMIN ↔ NUTRICIONISTA`), nova versão por clonagem de um questionário **ativo**, que desativa o anterior na mesma transação (saldo zero; a de um excluído consome, ver a tabela), edição que não aumenta a contagem, exclusão, leitura. Na dúvida, compare o `contarUso` antes e depois da operação: se aumenta, consome; `incremento` é esse aumento.

Em vínculos, a chave é a do **perfil de destino** (`data.perfil`), nunca a do vínculo atual: reativar como SECRETARIA quem saiu como NUTRICIONISTA consome `max_secretarias`. Se já existir um helper que mapeia perfil → chave (o SAASN-220 cria o `chaveCotaDoPerfil`), use-o em vez de repetir o mapeamento.

### 3.2 Onde e como chamar

```ts
import { CHAVES_COTA } from "@nutricao/shared";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";

export async function criarAlimento(clinicaId: string, data: AlimentoInput) {
  // Trabalho lento (bcrypt, chamadas externas) vai ANTES da trava.
  return comTravaDaClinica(clinicaId, async (tx) => {
    // FKs do payload, permissões e conflitos: pelo mesmo tx.
    await assertQuota(tx, clinicaId, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM); // antes de gravar
    return tx.alimento.create({ data: { ...data, clinicaId } });        // mesmo tx
  });
}
```

Regras (todas já cobradas pela regra 05 §1):
1. **Dentro do `comTravaDaClinica`**, que trava a linha da clínica como primeira instrução. O `assertQuota` só aceita o `TransacaoTravada` desse wrapper: `prisma` global ou `tx` de `$transaction` comum não compilam. **Nunca** contorne com cast (`as never`, `as TransacaoTravada`) fora de spec.
2. **Antes da escrita**, e a escrita usa **o mesmo `tx`** do callback.
3. **Nunca** chame `comTravaDaClinica` dentro de outra transação (outra conexão: a trava some antes da gravação de fora). Se o service já tem um `prisma.$transaction`, troque-o pelo `comTravaDaClinica`.
4. `clinicaId` é o da sessão (controller → service), o mesmo passado ao wrapper. Nunca do body.
5. Não passe o total nem conte por conta própria: o `assertQuota` lê os limites pela transação (`lerEntitlementsNaTransacao`, sem cache) e conta com `contarUso`.
6. Uma operação que ocupa duas cotas chama `assertQuota` uma vez por chave, na mesma transação.
7. Cota não muda quem pode fazer: guards de perfil e `relerPerfilDoAtor` continuam valendo como antes.

---

## Passo 4 — Cache depois de Escritas Comerciais

- `invalidarEntitlements(clinicaId)` é obrigatório **depois do commit** de toda escrita em assinatura, adicional ou cortesia (troca de plano, contratação, cortesia do operador).
- Criar/excluir item contado (template, alimento, vínculo) **não** invalida nada: o uso não fica em cache, só os limites.

---

## Passo 5 — Registrar uma Chave Nova

Só quando nenhuma chave existente serve (cada módulo pago futuro traz a sua). Adicional sobre chave existente (ex.: pacote de +10 secretárias) é só uma linha em `adicionais` via migration, com `efeitoJson` (`PACOTE_COTA` / `COTA_ILIMITADA` / `LIBERA_RECURSO`), `ativo = false` até existir gateway, sem código.

**Recurso** (`boolean`):
1. `CHAVES_RECURSO` em `packages/shared/src/constants/limites.ts`, com comentário do que libera.
2. Migration nova com `UPDATE "planos"` ligando o recurso **só** nos planos que o incluem (ausente vale `false`) e, se for vendido avulso, o adicional `LIBERA_RECURSO` com `ativo = false`. Nunca edite migration já aplicada.
3. Teste **próprio** da migration, lendo o `migration.sql` como o `catalogo-limites.spec.ts` faz. Aquele spec só lê `jsonb_set` em `cotas_json` e o teste "PRO libera todos os recursos" olha só o INSERT original: um `UPDATE` em `recursos_json` esquecido no PRO passaria verde.

**Cota** (`number | null`):
1. `CHAVES_COTA` em `limites.ts`.
2. `COTAS_GRATUITAS` (piso de segurança): o `tsc` obriga.
3. `ROTULO_COTA` em `assert-quota.ts` (texto da mensagem do `402`): o `tsc` obriga.
4. `case` novo em `contarUso` com `where: { clinicaId, ... }` + teste em `contadores-uso.spec.ts`. Sem o `case` o `switch` falha no `never`.
5. Migration nova com o valor em `cotas_json` de **todos** os planos (cota não tem padrão; sem a chave, ela cai no Gratuito), no formato que o spec do catálogo reconhece, um `UPDATE` por plano:
   ```sql
   UPDATE "planos"
   SET "cotas_json" = jsonb_set("cotas_json", '{max_receitas}', '5'::jsonb), "atualizado_em" = CURRENT_TIMESTAMP
   WHERE "codigo" = 'GRATUITO';
   ```
   Ilimitado é `'null'::jsonb`. Em `catalogo-limites.spec.ts`, atualize a expectativa de `COTAS_GRATUITAS` e, na primeira cota nova, troque no laço `for (const codigo of PLANOS)` a validação das cotas de `jsonsDaLinha(codigo)[0]` (só o INSERT original, sem a chave nova) por `cotasAposMigrations(codigo)`; senão o `cotasJsonSchema` estrito reprova todos os planos.
6. Valores de plano **nunca** no código: vivem no catálogo (`Plano.cotasJson`/`recursosJson`), editável pelo operador.

Nas duas: acrescente a chave em "Chaves controladas" da regra 05 §2. `meus-limites`, `useEntitlements` e o motor leem as chaves por `Object.values`, sem ajuste; cache antigo sem a chave vira *miss* sozinho (não afrouxe `limitesEmCacheSchema`).

---

## Passo 6 — Testes Obrigatórios (TDD)

No spec do service do módulo, com `prismaMock` e o `$transaction` executando o callback (`prismaMock.$transaction.mockImplementation(async (fn) => fn(prismaMock))`). Mocke o `assertQuota` para testar o service isolado:

```ts
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));
```

- [ ] `deve chamar assertQuota com a clínica da sessão e a chave <chave> antes de gravar`: `toHaveBeenCalledWith(prismaMock, CLINICA, CHAVES_COTA.X)`, exatamente com os argumentos da chamada (acrescente o `incremento` só se o service o passar) e `invocationCallOrder` de `prismaMock.$queryRaw` (trava) < `assertQuota` < `create/update`.
- [ ] `deve responder 402 QUOTA_EXCEEDED e não gravar quando a cota estiver cheia`: `assertQuota` rejeita com `new AppError(msg, 402, CODIGOS_ERRO.QUOTA_EXCEEDED)`; o `create/update` não é chamado.
- [ ] Uma linha por transição do Passo 3.1 que o card cobre (reativar, trocar categoria...), e `não deve chamar assertQuota` nas que não consomem (troca na mesma categoria, edição que não muda a categoria, clonagem de questionário ativo).
- [ ] `deve passar quando o limite for null`: no service, `assertQuota` resolvido; o comportamento do `null` em si já está em `assert-quota.spec.ts`. Se o card mexer no contador ou na trava, teste ali com `comoTransacaoTravada` (`apps/api/src/test/transacao-travada.ts`).
- [ ] **Corrida**: sem Postgres na CI (SAASN-226), a prova é estrutural: trava, `assertQuota` e gravação no **mesmo** `tx`, nessa ordem, dentro de **um** `$transaction` (`toHaveBeenCalledOnce`). Nada de `prisma.<model>` global entre a trava e a escrita.
- [ ] Itens acima da cota: `deve continuar editando/lendo/excluindo <item> com a cota estourada` (sem `assertQuota` nesses caminhos).
- [ ] `featureGuard`: na rota/controller, `deve responder 402 FEATURE_LOCKED sem o recurso` e `deve responder 403 (não 402) ao perfil sem permissão` (ordem dos guards). Filtro silencioso: `deve limitar a 30 dias e sinalizar periodoLimitado sem o recurso` e `não deve limitar com o recurso`.

---

## Passo 7 — Front (`apps/web`)

- Botão de criação: `const { podeCriar, uso, limite } = useEntitlements();` → `disabled={!podeCriar(CHAVES_COTA.X)}` com texto do tipo "2 de 2 modelos". Recurso: `temFeature(CHAVES_RECURSO.Y)`.
- Sem dados (carregando ou erro) o hook **não bloqueia**: a trava de verdade é a API. Telas que não podem piscar usam `carregando`.
- Depois de criar ou excluir item contado: `queryClient.invalidateQueries({ queryKey: CHAVE_MEUS_LIMITES })`.
- O `402` (`QUOTA_EXCEEDED`/`FEATURE_LOCKED`) é tratado pelo modal global de upgrade no interceptor de `services/api.ts` (F2.4, SAASN-224). A tela de origem **não engole** a rejeição nem abre modal próprio; até a F2.4 existir, mostra a mensagem do erro como qualquer outro.
- Nada de `api.*` direto em `.tsx`: limites só via `useEntitlements` / `services/assinaturas.ts`.

---

## O que NUNCA Fazer

- ❌ Checar nome ou código de plano/adicional (`if (plano === 'PRO')`, `planoCodigo === 'GRATUITO'`, `if (adicional.codigo === ...)`). O único que conhece códigos é o módulo `assinaturas` (motor e plano padrão da clínica nova).
- ❌ Contar fora da transação travada, ler o limite do cache (`obterEntitlements`) para decidir uma cota, ou somar `uso` no service.
- ❌ `assertQuota` com `prisma` global, `tx` de `$transaction` comum ou cast; `comTravaDaClinica` dentro de outra transação; gravar pelo `prisma` global depois do `assertQuota`.
- ❌ Bloquear leitura, edição (que não aumente a contagem), uso ou exclusão de itens já criados acima da cota (downgrade): só o **novo** é barrado.
- ❌ `featureGuard` antes do guard de perfil, ou em listagem que deveria só filtrar (relatórios de 30 dias).
- ❌ Pegar `clinicaId` do body/query para limites.
- ❌ Valor de cota/recurso no código ou editar migration já aplicada para mudar o catálogo.
- ❌ Esquecer `invalidarEntitlements` depois de escrever em assinatura, adicional ou cortesia.

## Checklist Final
- [ ] Cada operação do card com a trava do Passo 1 (ou explicitamente nenhuma).
- [ ] Testes do Passo 6 verdes; `npm run lint`, `npm test`, `npm run build` com 0 erros (`pre-pr-check`).
- [ ] Chave nova? Passo 5 completo e regra 05 §2 atualizada.

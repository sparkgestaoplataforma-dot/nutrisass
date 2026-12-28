---
name: criar-modulo-api
description: >-
  Use this skill when creating a new endpoint, service, or module in apps/api,
  or when adding new backend business logic in NutriSaaS. Enforces Clean Architecture,
  multi-tenant clinicaId + FK isolation, RBAC, Entitlements/Quotas, Zod validation
  in @nutricao/shared, and TDD.
---

# Skill: Criar ou Expandir Módulo na API (`@nutricao/api`)

Siga este passo a passo sempre que criar um novo endpoint ou adicionar/alterar uma regra de negócio no backend.

## Passo 1 — Definir o Contrato em `@nutricao/shared` (Anti-Mass Assignment)
1. Toda rota `POST`, `PUT` ou `PATCH` que receba `req.body` **exige** schema Zod em `packages/shared/src/schemas/<modulo>.schema.ts`.
2. Exporte o schema e o tipo inferido (`z.infer<typeof schema>`) em `packages/shared/src/schemas/index.ts` e `packages/shared/src/index.ts`.
3. Compile o pacote compartilhado:
   `npm run build --workspace=@nutricao/shared`

## Passo 2 — Checklist de Segurança, RBAC, FKs e Planos (Antes de Codar)
Responda explicitamente para o endpoint:
1. **Guard de Acesso (`.agents/rules/02-regras-negocio-seguranca.md`)**:
   - Manipula dados clínicos? → `clinicalGuard` (`ADMIN` e `NUTRICIONISTA`; `SECRETARIA` recebe `403`).
   - Manipula gestão administrativa? Dados e modo da `clinica` → `roleGuard('PROPRIETARIO')`; parte financeira de `assinaturas` → `proprietarioGuard` (não libera os demais perfis no modo AUTONOMO); `usuarios` e escrita em `convenios` → `roleGuard('ADMIN')` (o proprietário sempre passa; a restrição por perfil do alvo fica no service, ver regra 02 seção 3).
   - Manipula catálogos clínicos (`alimentos`, `exames`, `questionarios`/`modulos` escrita)? → `roleGuard('ADMIN', 'NUTRICIONISTA')`. Exceção: excluir exame base (`DELETE /exames/base/:id`) é só `roleGuard('ADMIN')` (SAASN-216).
   - É rota do Operador da Plataforma (`/api/backoffice/*`)? → `operadorMiddleware` + `BackofficeAuditLog` + zero retorno de prontuários nominais (LGPD).
2. **Chaves Estrangeiras (FKs) do Payload**:
   - Liste todos os IDs recebidos em `req.body` (`pacienteId`, `nutricionistaId`, `convenioId`, `alimentoId`, `medidaCaseiraId`, `perguntaId`, `exameBaseId`) que precisarão de `findFirst` comprovando pertença à `clinicaId` (ou `clinicaId: null` para TACO global).
3. **Limites do Plano (`.agents/rules/05-saas-planos-e-backoffice.md`)**: se a resposta a qualquer item abaixo for sim, siga o passo a passo de `.agents/skills/aplicar-entitlements/SKILL.md` (escolha da trava, transições que consomem cota, chave nova, testes e front).
   - Exige módulo pago? → `featureGuard('chave')` na rota (`402 FEATURE_LOCKED`).
   - Possui limite de quantidade no Gratuito? → `assertQuota(tx, clinicaId, 'chave', incremento)` dentro de `comTravaDaClinica(clinicaId, async (tx) => …)`, antes de gravar (`402 QUOTA_EXCEEDED`); o `assertQuota` só aceita o `tx` desse wrapper (`TransacaoTravada`, SAASN-219); a gravação usa o mesmo `tx` do callback e o wrapper nunca roda dentro de outra transação; `incremento` (padrão 1) é quanto a operação vai ocupar, e o `assertQuota` conta o uso atual sozinho. **Proibido** usar `if (plano === 'PRO')`.
   - Precisa de uma cota, um recurso ou um adicional novo? Nunca crie coluna, `if` por código de adicional nem regra no service. O que cada adicional libera fica declarado em **`Adicional.efeitoJson`**, validado por `efeitoAdicionalSchema`:
     - `{"tipo": "PACOTE_COTA", "cota": "<chave>", "incremento": N}` soma `N` à cota, multiplicado pela `AssinaturaAdicional.quantidade` quando `multiplicavel = true` (pacotes de assentos);
     - `{"tipo": "COTA_ILIMITADA", "cota": "<chave>"}` torna a cota ilimitada (`null`);
     - `{"tipo": "LIBERA_RECURSO", "recurso": "<chave>"}` liga o recurso.

     O motor de limites aplica esses efeitos de forma genérica sobre o plano. Dois casos:
     - **Adicional sobre uma chave que já existe** (ex.: um pacote de +10 secretárias): só uma linha nova em `adicionais`, via migration, sem código novo.
     - **Chave nova** (cota ou recurso que ainda não existe, ex.: o chatbot): registre a chave em `CHAVES_COTA`/`CHAVES_RECURSO` (`packages/shared/src/constants/limites.ts`) e, na mesma migration, atualize todos os planos. Cota nova exige o valor em `cotasJson` de **todos** os planos (toda chave de cota é obrigatória); recurso ausente vale `false`, então só os planos que incluem o recurso precisam de `UPDATE` no `recursosJson`. Depois proteja a rota (`featureGuard`) ou o service (`assertQuota`).

## Passo 3 — Escrever o Teste Unitário do Service Primeiro (TDD - Red)
1. Em `apps/api/src/modules/<modulo>/infra/<modulo>.service.spec.ts`, escreva os casos de teste usando `prismaMock` (`@/shared/providers/__mocks__/prisma`):
   - Caso de sucesso garantindo `clinicaId` no `where` / `data`.
   - Caso `AppError 404` quando o recurso principal **ou qualquer FK secundária do payload** pertence a outra `clinicaId`.
   - Casos de erro de domínio, RBAC ou limite de cota (`400`, `402`, `403`, `409`).
2. Rode o teste para confirmar a falha inicial (Red):
   `npm test --workspace=@nutricao/api`

## Passo 4 — Implementar no `<modulo>.service.ts` (TDD - Green)
1. Crie/atualize a função em `apps/api/src/modules/<modulo>/infra/<modulo>.service.ts`.
2. Use exclusivamente imports com alias `@/`:
   ```ts
   import { prisma } from '@/shared/providers/prisma';
   import { AppError } from '@/shared/middlewares/errorHandler';
   ```
3. **Regras Inegociáveis**:
   - Nunca faça `update` ou `delete` direto por `id` sem antes verificar `findFirst({ where: { id, clinicaId } })` (registros históricos têm `clinicaId` próprio; **nunca** filtre via `paciente: { vinculos: ... }`).
   - Valide todas as FKs do `body` contra `clinicaId`: `pacienteId` com `garantirPacienteVinculado`, profissionais com `garantirProfissionalVinculado` (`apps/api/src/modules/vinculos/infra/vinculos.service.ts`).
   - Envolva verificações de conflito de horário + escrita em `prisma.$transaction` com a linha-pai bloqueada; checagens que dependem da clínica (cota com `assertQuota`, perfis, modo) + escrita vão em `comTravaDaClinica` (nunca chame a trava no meio de uma transação).

## Passo 5 — Expor no `<modulo>.controller.ts` e `<modulo>.routes.ts`
1. No `<modulo>.controller.ts`, **não importe o `prisma`**. Apenas extraia `clinicaId = getClinicaId(req)`, chame o `<modulo>.service.ts` e retorne `res.status(...).json({ success: true, data })`.
2. No `<modulo>.routes.ts`, aplique `authMiddleware`, o guard correspondente (`clinicalGuard` / `roleGuard` e, depois deles, `featureGuard`) e `validate(schema)` / `validateQuery(schema)`.

## Passo 6 — Registrar nas Matrizes de Autorização e Service Web
1. **Toda rota nova** (clínica ou não, autenticada ou pública) entra em `MATRIZ_ROTAS` em `apps/api/src/test/matriz-rotas.ts`, com a chave `MÉTODO /api/caminho/:param` exatamente como registrada no Express. Sem isso o `route-authorization-matrix.spec.ts` quebra o `npm test`. Escolha a decisão pela tabela da regra 02, §3:
   - `publica("<limiter>")`: sem `authMiddleware`; a rota precisa ter esse limiter de `rateLimiter.ts`.
   - `SESSAO`: só `authSessaoMiddleware` (funciona sem clínica selecionada).
   - `OPERADOR`: rota de `/api/backoffice/*`, com `operadorMiddleware` (token de clínica recebe `401`).
   - `TODOS`, `CLINICOS`, `GESTAO`, `GESTAO_USUARIOS`, `SO_PROPRIETARIO` (ou `{ acesso: "clinica", permitidos: [...] }`): perfis que passam pelos guards em `CLINICA`; os demais devem receber `403`. O guard (`roleGuard`/`clinicalGuard`) vem **sempre antes** do `validate(...)`: a matriz manda corpo inválido para o perfil negado e exige `403`, nunca `422` (SAASN-217).
2. Se protegido pelo `clinicalGuard`, adicione também o endpoint no array `clinicalEndpoints` em `apps/api/src/test/clinical-authorization.spec.ts` (isolamento por `clinicaId`).
3. Crie/atualize o serviço tipado no frontend em `apps/web/src/services/<modulo>.ts`.

## Passo 7 — Validação Final
Execute:
```bash
npm test --workspace=@nutricao/api
npm run lint
```

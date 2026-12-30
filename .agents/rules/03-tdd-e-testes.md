# Regra 03 — TDD (Test-Driven Development) e Padrões de Testes Unitários

## 1. Fluxo Obrigatório Red → Green → Refactor
Toda nova funcionalidade, cálculo ou correção de bug deve começar pelo teste unitário:
1. **Red**: Escreva o teste descrevendo o comportamento esperado e execute `npm test` para vê-lo falhar.
2. **Green**: Implemente a regra no Service ou utilitário puro até o teste passar.
3. **Refactor**: Limpe duplicações mantendo todos os testes verdes.

## 2. Onde Escrever Cada Tipo de Teste
- **Regras de Negócio e Banco (Backend)**:
  - `apps/api/src/modules/<modulo>/infra/<modulo>.service.spec.ts`: Testa cada função do service usando `prismaMock` (`@/shared/providers/__mocks__/prisma`), cobrindo casos de sucesso, filtros por `clinicaId` e erros (`AppError 404 / 400 / 409 / 403`).
- **Adaptação HTTP (Backend)**:
  - `apps/api/src/modules/<modulo>/infra/<modulo>.controller.spec.ts`: Testa se o controller extrai parâmetros corretamente e retorna os status HTTP esperados (`200`, `201`, `204`).
- **Segurança e Isolamento Multi-Tenant (Backend)**:
  - `apps/api/src/test/matriz-rotas.ts` + `route-authorization-matrix.spec.ts` (SAASN-212): **toda rota registrada no app** (inclusive pública e não clínica) precisa estar declarada em `MATRIZ_ROTAS`, no mesmo PR que a cria, como `publica` (com o limiter de `rateLimiter.ts` que ela usa), `sessao` (só `authSessaoMiddleware`), `clinica` (perfis permitidos em `TipoClinica.CLINICA`, conforme a tabela da regra 02, §3), `operador` (painel `/api/backoffice/*`, só `operadorMiddleware`) ou `infra`. O spec sobe o `app` real, falha se uma rota registrada não estiver declarada (ou se uma declaração não existir mais) e confere por HTTP: limiter nas públicas, `401` sem token, `403 CLINICA_NAO_SELECIONADA` sem clínica e `403` para cada perfil negado. Não substitui a matriz clínica abaixo (que cobre o isolamento por `clinicaId`).
  - `apps/api/src/test/clinical-authorization.spec.ts`: Matriz obrigatória que testa automaticamente todos os endpoints clínicos contra acesso sem token (`401`), acesso por `SECRETARIA` em `CLINICA` (`403`), acesso por `NUTRICIONISTA`/`ADMIN` (`200`/`201`) tentativa de acesso cruzado entre `CLINICA_A` e `CLINICA_B` (`404`), vínculo `ClinicaUsuario` inativo ou inexistente (`403 VINCULO_INATIVO`), token de sessão encerrada ou de contexto anterior (`401`), mesmo usuário com perfis diferentes em clínicas diferentes, sessão sem clínica selecionada (`403 CLINICA_NAO_SELECIONADA`) e paciente compartilhado entre clínicas: sem aceite do termo cada clínica vê somente o histórico com o seu `clinicaId`; com aceite vigente do termo solicitado pela clínica da sessão a leitura inclui todo o histórico do paciente (o aceite de uma clínica não vale para outra; após a revogação volta ao próprio histórico), mas edição/exclusão de registro de outra clínica continua `404`. O fluxo de consentimento (token, identidade, aceite/recusa, replay, concorrência, revogação) é coberto em `consentimentos.service.spec.ts`. O isolamento deve ser verificado no `clinicaId` de primeiro nível do registro histórico, não em relações aninhadas.
- **Cálculos Clínicos e Utilitários (Frontend)**:
  - `apps/web/src/utils/nutricaoCalculos.spec.ts` e `apps/web/src/utils/utils.spec.ts`: Testam todas as fórmulas matemáticas, arredondamentos e casos de borda (`null`, `0`, valores negativos).

## 3. Isolamento de Ambiente nos Testes
- Nenhum teste unitário pode depender de conexões reais com PostgreSQL ou Redis.
- O provider `redis.ts` desativa conexões TCP automaticamente quando `NODE_ENV === 'test'` ou `VITEST` está ativo.

## 4. Suíte de Integração (Postgres real, SAASN-226)
Exceção controlada à seção 3: o que depende do comportamento real do Postgres (travas de linha, concorrência entre transações, atomicidade) não se prova com `prismaMock`. Para isso existe uma suíte separada:
- **Onde**: `apps/api/src/test/integracao/*.int.spec.ts`, com `apps/api/vitest.integration.config.ts` (sem o `setup.ts` do mock). O `npm test` unitário ignora `*.int.spec.ts`.
- **Como rodar**: `npm run test:integration` (raiz) com `DATABASE_URL` apontando para um banco **descartável cujo nome termine em `_test`** e as migrations aplicadas (`npx prisma migrate deploy` em `apps/api`). O `global-setup.ts` recusa qualquer outro banco, inclusive o do `apps/api/.env`. Redis não é usado (desligado em `NODE_ENV=test`). Local:
  ```bash
  docker run -d --rm --name nutrisaas-int-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=nutrisass_test -p 55432:5432 postgres:16
  export DATABASE_URL="postgresql://postgres:postgres@localhost:55432/nutrisass_test?schema=public" NODE_ENV=test
  (cd apps/api && npx prisma migrate deploy) && npm run test:integration
  ```
- **CI**: job `integration-tests` do `.github/workflows/ci.yml`, com Postgres 16 como service container.
- **Quando escrever um teste de integração**: mudança em `comTravaDaClinica`/`travarClinica`, no `assertQuota` ou nos contadores de uso, ou um service novo que dependa de concorrência real (cota, unicidade sob corrida). O teste unitário continua obrigatório; o de integração prova o efeito no banco.
- **Padrões**: cada teste cria a própria clínica (`fixtures.ts`), sem depender de limpeza nem de outro teste; espera de trava é medida com sessões paradas por `sinal()` e prazo (`terminaEm`), nunca com `sleep` solto. Todo teste que prova uma regra precisa falhar ao quebrá-la (ex.: trocar `FOR NO KEY UPDATE` por `FOR UPDATE`, ou tirar a trava). Exceção: testes de **documentação do padrão proibido** (num `describe` com esse nome), que só demonstram num banco real o que um service não pode fazer (gravar pelo `prisma` global dentro do callback, contar fora da trava) e não chamam código de produção.

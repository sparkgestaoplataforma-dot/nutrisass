# Roteiro de Ataque — NutriSaaS

Cada seção tem a **pergunta**, **como atacar** e os **casos reais** que a originaram. Aplique a todas as rotas, services, telas e migrations tocados pelo diff. As seções 1 a 9 são de lógica (onde está a maior parte do retrabalho); 10 a 15 são de segurança; 16 a 18 são de processo e ambiente.

Frequência nos PRs #18 a #38: estados/perfis de borda (9) > tela x API (7) > identidade global, escalonamento e migration/legado (5 cada) > promessa x código (4) > rota pública e corrida (3).

Ao adicionar um item: diga o caso real (card/PR), a pergunta e como provar.

---

## Hotspots — vasculhe sempre que o diff tocar (ou depender de) estes pontos

| Onde | Por quê |
| :-- | :-- |
| `usuarios.service.ts`: `criarUsuario` (ramo de **reativação**), `editarUsuario`, `excluirUsuario`, `garantirPermissaoSobrePerfil`, `garantirProprietarioIntocado` | #18, #28, #37, #38: escalonamento, reativação paralela, corrida, exceção do "próprio usuário" vazando para a exclusão |
| `pacientes.service.ts`: `criarPacienteClinica`, `editarPacienteClinica`, `vincularPacienteExistente`, `anonimizarFichaPaciente`, leitura pública do nome; `pacientes.routes.ts` (rotas públicas, `DELETE`, `/inativos`) | #18, #35: identidade global sobrescrita, cópia sobrevivendo à anonimização, rota pública lendo dado global |
| `clinica.service.ts`: `alterarModoClinica`, onboarding/criação de clínica | #37: troca de modo × cadastro de usuário; AUTONOMO libera tudo |
| `vinculos.service.ts` (`comTravaDaClinica`, `escopoLeituraHistorico`, `garantir*Vinculado`) | base do isolamento e das travas |
| `shared/middlewares/auth.ts` (`roleGuard`, `authMiddleware`), `clinicalGuard.ts`, `rateLimiter.ts`, `config/trust-proxy.ts` | todo perfil/modo novo passa por aqui |
| `packages/shared/src/constants/enums.ts` (`perfisGeridosPor`, `PERFIS_*`), schemas de usuário/paciente | tela e API leem daqui; schema de edição × valores do formulário (#33) |
| Web: `permissoesUsuarios.ts`, `permissoesPacientes.ts`, `anonimizacaoPaciente.ts`, `formularioUsuario.ts`, `UsuariosConfig.tsx`, `ConfigPage.tsx`, `Sidebar.tsx`, `OnboardingPage.tsx`, `AgendamentoModal.tsx`, `useAuth.ts` | divergência tela × API e comparações `perfil === 'ADMIN'` espalhadas |
| `apps/api/prisma/migrations/*` com backfill, `DROP COLUMN` ou índice único | #35, #37: premissas que dados legados não cumprem |

Procure também, em todo o `apps/web/src`, comparações literais de perfil: `grep -rnE "perfil\s*[!=]==\s*['\"]" apps/web/src`.

---

## Lógica

### 1. Estados, modos e perfis de borda
**Pergunta:** o fluxo funciona em **todos** os estados que o dado e o ator podem ter?
**Como atacar:** monte a tabela de combinações que se aplicam e teste as que o diff não cobre:
- `TipoClinica` `CLINICA` **e** `AUTONOMO` (em AUTONOMO `roleGuard` e `clinicalGuard` liberam qualquer perfil: todo segundo vínculo ativo nesse modo é escalonamento), e a troca entre eles no meio da operação;
- perfis `PROPRIETARIO`, `ADMIN`, `NUTRICIONISTA`, `SECRETARIA`;
- **o ator agindo sobre si mesmo** — e se a exceção "o próprio usuário pode" vale só para a operação pretendida (editar dados) ou vaza para outras (excluir, trocar perfil, trocar senha/e-mail);
- vínculo `ATIVO`/`INATIVO`, clínica `ativa: false`, registro oculto (`ativo: false`), ficha anonimizada, identidade compartilhada entre clínicas;
- termo de compartilhamento ausente, aceito, revogado, aceito para **outra** clínica;
- sessão sem clínica, token de contexto anterior;
- fases intermediárias de um roll-out em várias tasks (o que fica permitido entre o card N e o N+1).
**Casos reais:** PR #38 — `garantirPermissaoSobrePerfil` libera o ADMIN agindo sobre si mesmo; como `excluirUsuario` usa a mesma função, o ADMIN exclui o próprio vínculo (achado pelo revisor). PR #33 — o formulário de edição carregava `perfil: PROPRIETARIO`, recusado pelo schema de edição: o proprietário não salvaria a própria linha. PR #37 — AUTONOMO com dois vínculos ativos daria prontuário à SECRETARIA. PR #37 — entre a 0.3a.1 e a 0.3a.2 a regra do último ADMIN deixou de valer.

### 2. Tela x API
**Pergunta:** para cada perfil e cada modo, a tela mostra **exatamente** o que a API aceita, nem mais nem menos?
**Como atacar:** para cada regra do diff, ache a checagem no service e na tela.
- a tela esconde, mas a API aceita → bloqueador de segurança (regra só na tela);
- a tela oferece o que a API recusa, ou esconde o que a API aceita → retrabalho de UX;
- tela e service devem ler a mesma fonte (`perfisGeridosPor` etc.), não duplicar `perfil === 'ADMIN'`;
- o formulário valida com o **mesmo** schema Zod da API, em criar **e** editar, com os valores iniciais reais (inclusive do proprietário/próprio usuário);
- rótulos e textos ainda descrevem o modelo antigo? (ex.: "Administrador" para o proprietário);
- ordem de efeitos no front: gravar token/estado antes de uma chamada que pode falhar; enviar antes do carregamento terminar.
**Casos reais:** SAASN-175/PR #28 — a tela oferecia à SECRETARIA perfis e botões que a API negava. PR #35 — `podeAnonimizarPaciente` comparava `perfil === 'ADMIN'` e escondia o botão do PROPRIETARIO. PR #38 — tela esconde "excluir" do próprio ADMIN, API aceita. PR #37 — `OnboardingPage` dizia "Seu Acesso (Administrador)". PR #33 — formulário validava só o CPF. PR #18 — `useSelecionarClinica` gravava tokens da clínica B antes do `getMe()`; envio do questionário antes do termo carregar.

### 3. Identidade global x dado da clínica
**Pergunta:** uma clínica consegue alterar, zerar ou ler dado que pertence a outra (`Usuario`, `Paciente`, `AceiteTermo`)?
**Como atacar:** paciente/usuário com vínculo em A e B; faça a operação em B e confira o que mudou para A. Cadastro, edição e **reativação** gravam só no vínculo (`ClinicaUsuario`/`ClinicaPaciente`); dados globais (CPF, sexo, nascimento, e-mail de identidade) só mudam pelos caminhos da regra 02 §1. A tela lê a ficha **desta** clínica, não a identidade global.
**Casos reais:** PR #18 — editar paciente em B trocava nome/CPF e zerava sexo/nascimento para todas as clínicas; reativar usuário sobrescrevia nome, e-mail, CPF e senha globais; cadastrar CPF existente devolvia a ficha da outra clínica. PR #35 — Comparativo mostrava o nome digitado por outra clínica.

### 4. Todos os caminhos do dado
**Pergunta:** o diff mudou como um dado é gravado, lido, ocultado ou apagado. **Todos** os outros caminhos que chegam ao mesmo estado continuam coerentes e passam pela mesma checagem?
**Como atacar:** `grep` pelo model e pelos campos (`prisma.<model>.`, `tx.<model>.`, nome do campo) em `apps/api/src` **e** `apps/web/src`. Inclua: reativação, re-vínculo, onboarding, criação de clínica, troca de modo, seed, rotas públicas, cópias/caches (Redis), PDF, relatórios, dashboard, socket.
**Casos reais:** PR #28 — reativar um vínculo como NUTRICIONISTA era outro caminho para o mesmo escalonamento. PR #35 — a anonimização limpava `ClinicaPaciente`, mas a cópia em `Paciente` sobrevivia e a rota pública `/pacientes/:id/nome` a lia.

### 5. Depois da operação, o que sobra (LGPD)
**Pergunta:** depois de anonimizar, excluir ou encerrar, algum dado pessoal ainda pode ser lido? Por qual tabela, rota, cache ou log? Ainda existe base legal para mantê-lo (quantas clínicas o titular tem)?
**Como atacar:** liste todas as colunas com dado pessoal do titular (`schema.prisma`) e para cada uma diga quem ainda lê depois da operação. Exceções deliberadas (ex.: `GET /pacientes/inativos`) não podem expor mais do que a ação a que se destinam.
**Casos reais:** PR #35 — cópia da ficha em `Paciente`; `Paciente.email` vindo da ficha da primeira clínica continua após a anonimização quando não há outra clínica (ainda aberto).

### 6. Promessa x código
**Pergunta:** tudo o que o card, a descrição do PR, os comentários e as docstrings afirmam é verdade no código?
**Como atacar:** para cada promessa, ache a linha que a cumpre e o teste que a cobre. Comentário do tipo "com X bloqueado, nenhum Y acontece" exige conferir **todos** os caminhos que fazem Y. Escreva o teste que derruba o comentário.
**Casos reais:** PR #18 — descrição dizia "CPF existente é rejeitado (409)", o código vinculava e devolvia a ficha da outra clínica; comentário dizia "nenhum token do contexto anterior continua válido", e continuava. PR #37 — `alterarModoClinica` prometia que a trava impedia novos usuários; `criarUsuario` não disputava a trava.

### 7. A própria regra está certa?
**Pergunta:** a regra 02/plano/card que o código segue tem furo? O PR cria, relaxa ou muda uma regra que não está no card nem no plano? O card ainda é verdade na `develop`?
**Como atacar:** para cada regra que o diff aplica, pergunte o que o perfil mais baixo consegue fazer com ela. Compare as mudanças em `.agents/rules` e no plano com o card. Desvios declarados pelo implementador ("abri exceção para…") são achados até o usuário decidir.
**Casos reais:** PR #28 — a regra documentada só bloqueava ADMIN para a SECRETARIA; ela podia criar NUTRICIONISTA e chegar ao prontuário. PR #35 — três regras novas (operador não anonimiza etc.) decididas dentro do PR. PR #38 — exceção "ADMIN edita o próprio cadastro" fora do card. PR #33 — parte do card já estava corrigida na develop.

### 8. Atualização parcial e campos ausentes
**Pergunta:** um `PUT`/`PATCH` sem um campo opcional apaga o valor que existia?
**Como atacar:** envie o payload mínimo aceito pelo schema e confira o `data` passado ao `update`. `undefined` mantém; `null` apaga.
**Caso real:** PR #18 — editar sem `sexo`, `dataNascimento` ou `validadeCarteira` zerava esses campos.

### 9. Migrations e dados legados
**Pergunta:** os dados que já existem em produção cumprem a premissa nova? A migration destrói dado? O que acontece nas linhas que não cumprem quando uma proteção é removida?
**Como atacar:** leia cada migration do diff: backfill cobre todos os casos (ex.: clínica só com SECRETARIA)? `DROP COLUMN` tem trava que aborta se houver dado sem destino? Validação nova (Zod) aceita os valores legados (CPF inválido do seed antigo) no `PUT`?
**Casos reais:** PR #37 — backfill do proprietário deixa sem dono a clínica só com SECRETARIA; PR #38 removeu a regra do último ADMIN contando com essa premissa. PR #35 — `DROP` de 16 colunas de `pacientes` (trava feita e testada). PR #18 — CPF inválido de pacientes migrados quebrava o `PUT`.

---

## Segurança

### 10. Escalonamento de perfil
**Pergunta:** com o perfil mais baixo que pode chamar o endpoint, consigo criar, promover, trocar senha/e-mail ou transferir algo para um perfil mais alto?
**Como atacar:** SECRETARIA contra rota clínica e contra usuário clínico (criar, promover, trocar senha/e-mail); ADMIN contra outro ADMIN e contra o PROPRIETARIO; qualquer um concedendo `PROPRIETARIO`; usuário trocando o **próprio** perfil; `perfil`/`clinicaId`/`usuarioId` no corpo; transferência de propriedade para SECRETARIA.
**Casos reais:** SAASN-175/PR #28, SAASN-183, PR #29 (destino da transferência).

### 11. Corrida (checar e depois gravar)
**Pergunta:** existe checagem (conflito, contagem, cota, perfil, modo) seguida de gravação que duas requisições simultâneas atravessam juntas?
**Como atacar:** checagem e gravação no mesmo `$transaction`, **depois** do `SELECT ... FOR UPDATE` da linha-pai (para a clínica, dentro do `comTravaDaClinica`, com `FOR NO KEY UPDATE`; ataque gravação fora do `tx` do callback, wrapper dentro de outro `$transaction` e cast do `TransacaoTravada`); leitura pelo `tx`, não pelo `prisma` global; **todos** os caminhos que gravam o mesmo estado disputam a **mesma** trava (inclusive reativação via `UPDATE`). Prove pela ordem das chamadas no mock (`toHaveBeenCalledBefore` / `invocationCallOrder`).
**Casos reais:** SAASN-185 (conflito de agenda), SAASN-197 e PR #28 (contagem do último ADMIN fora da transação), PR #37 (troca de modo × cadastro/reativação).

### 12. Rota pública
**Pergunta:** a rota precisa ser pública? Tem limiter próprio? O que devolve para um id qualquer? Aceita gravar algo que exige identidade?
**Como atacar:** confira se é registrada antes do `authMiddleware`; chame sem token com ids válidos de outra clínica, de ficha anonimizada e de vínculo inativo.
**Casos reais:** SAASN-170 (`redefinir-senha` trocava senha só com o e-mail), PR #18 (questionário público gravava consentimento), SAASN-190/PR #27 (nome público sem rate limit), PR #35 (nome público lia o dado global).

### 13. Outra clínica (IDOR)
**Pergunta:** cada `:id` e cada FK do payload/query é filtrado pela `clinicaId` da sessão?
**Como atacar:** usuário da clínica B com ids da A em `:id`, `pacienteId`, `nutricionistaId`, `convenioId`, `alimentoId`, `medidaCaseiraId`, `perguntaId`, `exameBaseId`, `questionarioId`. Esperado: 404 e nenhuma gravação. `update`/`delete` por `id` sem `findFirst({ id, clinicaId })` antes é bloqueador.
**Casos reais:** SAASN-172, 173, 178, 179, 180.

### 14. Dado clínico para quem não pode ver
**Pergunta:** a SECRETARIA ou outra clínica recebe relação clínica por uma rota não clínica?
**Como atacar:** `GET /pacientes/:id`, agendamentos, relatórios, dashboard, socket: inspecione `include`/`select` para a SECRETARIA e para clínica sem aceite. Histórico só via `escopoLeituraHistorico`/`escopoLeituraRegistro`.
**Casos reais:** SAASN-174 (broadcast no Socket.IO), PR #18 (histórico compartilhado sem consentimento válido).

### 15. Entrada não validada
**Pergunta:** toda rota com corpo tem `validate(schema)` do `@nutricao/shared`, e o service não repassa `req.body` cru ao Prisma?
**Como atacar:** envie campo extra (`clinicaId`, `perfil`, `ativo`, `id`) e confira o `data` gravado.
**Caso real:** SAASN-176.

---

## Processo e ambiente

### 16. Infraestrutura e ambiente
**Pergunta:** atrás do proxy, `req.ip` é o IP do cliente? Um `X-Forwarded-For` forjado muda a contagem? Toda variável de ambiente nova existe em produção, e o que sai (link, e-mail) se ela faltar?
**Casos reais:** SAASN-196/PR #26 — sem `trust proxy`, um atacante esgotava a cota de login de todos; produção sem `APP_WEB_URL`/`RESEND_API_KEY` (links para `localhost`, e-mail não sai).

### 17. Dependência entre PRs
**Pergunta:** o PR depende de outro ainda não mergeado (empilhado ou paralelo)? Ficou ajuste "para quando os dois estiverem na develop"? Depois dos dois merges, o estado combinado é coerente?
**Como atacar:** `gh pr list --state open`; simule o merge (`git merge --no-commit --no-ff`) com os PRs abertos que tocam os mesmos arquivos/regras; liste pendências cruzadas no relatório.
**Casos reais:** PR #38 × #35 — quem anonimiza (§4.1.6 e `podeAnonimizarPaciente`) só pode ser ajustado depois dos dois merges.

### 18. Teste com falso verde
**Pergunta:** os testes que cobrem a mudança rodam de verdade e exercitam o comportamento novo?
**Como atacar:** guard/regra nova coberta só por teste HTTP e não no service (ou vice-versa); E2E sem o perfil novo; teste que mocka exatamente a função que deveria ser testada; script que não roda em todos os ambientes.
**Casos reais:** PR #38 — guards de `clinica` só no teste HTTP; PR #37 — E2E sem cenários do PROPRIETARIO; PR #35 — `npm test` do web usa `NODE_PATH=` e não roda no Windows.

# Roteiro de Ataque — NutriSaaS

Cada seção tem a **pergunta**, **como atacar** e o **caso real** que a originou. Aplique a todas as rotas, services e telas tocados pelo diff. Seções 1 a 6 são de lógica (onde está a maior parte do retrabalho); 7 a 12 são de segurança.

Ao adicionar um item: diga o caso real (card/PR), a pergunta e como provar.

---

## Lógica

### 1. Promessa x código
**Pergunta:** tudo o que o card, a descrição do PR, os comentários e as docstrings afirmam é verdade no código?
**Como atacar:** para cada promessa, ache a linha que a cumpre e o teste que a cobre. Comentário do tipo "com X bloqueado, nenhum Y acontece" exige conferir **todos** os caminhos que fazem Y.
**Casos reais:** PR #18 — descrição dizia "CPF existente é rejeitado (409)", o código vinculava e devolvia a ficha da outra clínica. PR #37 — `alterarModoClinica` dizia que a trava impedia novos usuários, mas `criarUsuario` não disputava a trava.

### 2. Todos os caminhos do dado
**Pergunta:** o diff mudou como um dado é gravado, lido, ocultado ou apagado. Todos os outros lugares que leem/gravam esse dado continuam coerentes?
**Como atacar:** `grep` pelo model, pelos campos e pelo helper (`prisma.<model>.`, `tx.<model>.`, nome do campo) em `apps/api/src` **e** `apps/web/src`. Inclua: rotas públicas, onboarding, seed, reativação, cópias/caches (Redis), PDF, relatórios, dashboard, socket.
**Casos reais:** PR #35 — a anonimização limpava `ClinicaPaciente`, mas a cópia em `Paciente` sobrevivia e a rota pública `/pacientes/:id/nome` lia essa cópia. A tela Comparativo usava a rota pública e mostrava o nome de outra clínica.

### 3. Identidade global x dado da clínica
**Pergunta:** uma clínica consegue alterar, zerar ou ler dado que pertence a outra (`Usuario`, `Paciente`, `AssinaturaTermo`)?
**Como atacar:** paciente/usuário com vínculo em A e B; faça a operação em B e confira o que mudou para A. Confira que cadastro, edição e **reativação** gravam só no vínculo (`ClinicaUsuario`/`ClinicaPaciente`) e que dados globais (CPF, sexo, nascimento, e-mail de identidade) só mudam pelos caminhos da regra 02 §1.
**Casos reais:** PR #18 — editar paciente em B trocava nome/CPF e zerava sexo/nascimento para todas as clínicas; reativar usuário sobrescrevia nome, e-mail, CPF e senha da identidade global.

### 4. Atualização parcial e campos ausentes
**Pergunta:** um `PUT`/`PATCH` sem um campo opcional apaga o valor que existia? Um campo opcional no Zod vira `undefined` ou `null` no Prisma?
**Como atacar:** envie o payload mínimo aceito pelo schema e confira o `data` passado ao `update`. `undefined` mantém; `null` apaga.
**Caso real:** PR #18 — editar sem `sexo`, `dataNascimento` ou `validadeCarteira` zerava esses campos.

### 5. Estados, modos e perfis de borda
**Pergunta:** o fluxo funciona em todos os estados que o dado pode ter?
**Como atacar:** percorra a combinação que se aplica:
- `TipoClinica` `CLINICA` **e** `AUTONOMO` (e a troca entre eles no meio da operação);
- perfis `PROPRIETARIO`, `ADMIN`, `NUTRICIONISTA`, `SECRETARIA`, incluindo o usuário agindo sobre **si mesmo**;
- vínculo `ATIVO`/`INATIVO`, clínica `ativa: false`, registro oculto (`ativo: false`), ficha anonimizada;
- termo de compartilhamento ausente, aceito, revogado, aceito para **outra** clínica;
- sessão sem clínica, token de contexto anterior;
- dados legados/migrados (CPF inválido do seed antigo, campos nulos).
**Casos reais:** PR #33 — o formulário de edição carregava `perfil: PROPRIETARIO`, que o schema de edição não aceita: o proprietário não conseguiria salvar a própria linha. PR #18 — CPF inválido de pacientes migrados fazia o `PUT` falhar.

### 6. Tela x API
**Pergunta:** a tela e a API aplicam a **mesma** regra?
**Como atacar:** para cada regra do diff, ache a checagem na API (service) e na tela. Dois erros possíveis:
- a tela esconde, mas a API aceita (regra só na tela) → bloqueador de segurança;
- a tela mostra/permite, mas a API recusa, ou a tela esconde o que a API aceita → retrabalho de UX.
Confira se tela e service leem a mesma fonte (ex.: `perfisGeridosPor` em `@nutricao/shared`) em vez de duplicar a regra. No front, confira também a ordem de efeitos (gravar token antes de uma chamada que pode falhar, envio antes do carregamento terminar).
**Casos reais:** SAASN-175 — a tela de usuários ofereceu à SECRETARIA mais do que a API permitia. PR #35 — `podeAnonimizarPaciente` comparava `perfil === 'ADMIN'` e escondia o botão do PROPRIETARIO, que a API aceitava. PR #18 — `useSelecionarClinica` gravava tokens da clínica B antes do `getMe()`.

---

## Segurança

### 7. Rota pública
**Pergunta:** a rota precisa ser pública? Se sim, tem limiter próprio e não devolve dado além do mínimo?
**Como atacar:** confira se a rota é registrada antes do `authMiddleware`. Chame sem token. Veja o que ela devolve e se aceita gravar algo que deveria exigir identidade (consentimento, senha, resposta).
**Casos reais:** SAASN-170 — `redefinir-senha` público trocava a senha só com o e-mail. PR #18 — rota pública de questionário gravava o consentimento de compartilhamento.

### 8. Outra clínica (IDOR)
**Pergunta:** cada `:id` da rota e cada FK do payload/query é filtrado pela `clinicaId` da sessão?
**Como atacar:** usuário da clínica B com ids da clínica A em `:id`, `pacienteId`, `nutricionistaId`, `convenioId`, `alimentoId`, `medidaCaseiraId`, `perguntaId`, `exameBaseId`, `questionarioId`. Esperado: 404 e nenhuma gravação. Conferir `update`/`delete` por `id` sem `findFirst({ id, clinicaId })` antes.
**Casos reais:** SAASN-172, 173, 178, 179, 180.

### 9. Escalonamento de perfil
**Pergunta:** algum perfil consegue fazer o que a matriz da regra 02 §3 nega?
**Como atacar:** SECRETARIA contra rota clínica e contra usuário clínico; ADMIN contra outro ADMIN e contra o PROPRIETARIO; qualquer um concedendo `PROPRIETARIO`; usuário trocando o **próprio** perfil; `perfil`/`clinicaId`/`usuarioId` enviados no corpo.
**Casos reais:** SAASN-175, 183.

### 10. Corrida (checar e depois gravar)
**Pergunta:** existe uma checagem (conflito, contagem, cota, perfil, modo) seguida de gravação que duas requisições simultâneas podem atravessar juntas?
**Como atacar:** a checagem e a gravação estão no mesmo `$transaction`, **depois** do `SELECT ... FOR UPDATE` da linha-pai? A leitura usa o `tx` e não o `prisma` global? **Todos** os caminhos que gravam o mesmo dado disputam a mesma trava (incluindo reativação via `UPDATE`)? Prove pela ordem das chamadas no mock.
**Casos reais:** SAASN-185 (conflito de agenda), SAASN-197 (último ADMIN), PR #37 (troca de modo x cadastro/reativação de usuário).

### 11. Dado clínico para quem não pode ver
**Pergunta:** a SECRETARIA ou outra clínica recebe relação clínica por uma rota não clínica?
**Como atacar:** `GET /pacientes/:id`, agendamentos, relatórios, dashboard, socket: inspecione o `include`/`select` para a SECRETARIA e para clínica sem aceite do termo. Leitura de histórico tem que usar `escopoLeituraHistorico`/`escopoLeituraRegistro`.
**Casos reais:** SAASN-174 (broadcast de agendamentos no Socket.IO), PR #18 (histórico compartilhado sem consentimento válido).

### 12. Entrada não validada
**Pergunta:** toda rota com corpo tem `validate(schema)` com schema do `@nutricao/shared`, e o service não repassa `req.body` cru ao Prisma?
**Como atacar:** envie campo extra (`clinicaId`, `perfil`, `ativo`, `id`) e confira o `data` gravado.
**Caso real:** SAASN-176.

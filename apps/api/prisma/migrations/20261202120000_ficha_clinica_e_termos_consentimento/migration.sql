-- Ficha cadastral por clínica + termos versionados e assinaturas de consentimento.
--
-- 1. `clinica_paciente` passa a guardar a ficha cadastral de CADA clínica. Backfill
--    não destrutivo: cada vínculo existente recebe uma cópia dos dados atuais da
--    identidade (`pacientes`), que permanecem intactos. Nenhum dado é apagado ou
--    sobrescrito (as colunas são novas; COALESCE preserva qualquer valor já presente).
--    Para pacientes já compartilhados, cada clínica recebe os mesmos dados que já
--    enxergava antes desta migração — não há nova exposição.
-- 2. Remove `pacientes.termo_assinado`. Decisão de negócio: os consentimentos legados,
--    coletados pela rota pública do questionário, são DESCARTADOS e não viram aceites.
--    O acesso ao histórico de outras clínicas passa a exigir o novo termo, solicitado
--    por cada clínica e aceito pelo paciente.
-- 3. Cria `termos` (documentos globais versionados) e `assinaturas_termos`
--    (solicitações, decisões e controle dos tokens), com constraints de coerência.
-- 4. Publica a versão 1 do termo de compartilhamento de dados do paciente.

-- CreateEnum
CREATE TYPE "TipoTermo" AS ENUM ('COMPARTILHAMENTO_DE_DADOS_PACIENTE');

-- CreateEnum
CREATE TYPE "StatusAssinaturaTermo" AS ENUM ('PENDENTE', 'ACEITO', 'RECUSADO', 'REVOGADO', 'EXPIRADO');

-- AlterTable: ficha cadastral por clínica (nome anulável apenas durante o backfill)
ALTER TABLE "clinica_paciente"
  ADD COLUMN "nome" TEXT,
  ADD COLUMN "email" TEXT,
  ADD COLUMN "telefone" TEXT,
  ADD COLUMN "whatsapp" TEXT,
  ADD COLUMN "identidade" TEXT,
  ADD COLUMN "uf_identidade" TEXT,
  ADD COLUMN "orgao_expedidor" TEXT,
  ADD COLUMN "endereco" TEXT,
  ADD COLUMN "bairro" TEXT,
  ADD COLUMN "municipio" TEXT,
  ADD COLUMN "uf" TEXT,
  ADD COLUMN "cep" TEXT,
  ADD COLUMN "profissao" TEXT,
  ADD COLUMN "escolaridade" TEXT,
  ADD COLUMN "nome_mae" TEXT,
  ADD COLUMN "numero_carteira" TEXT,
  ADD COLUMN "validade_carteira" TIMESTAMP(3);

-- Backfill: copia os dados da identidade para cada vínculo, somente onde vazio.
UPDATE "clinica_paciente" AS cp
SET
  "nome"              = COALESCE(cp."nome", p."nome"),
  "email"             = COALESCE(cp."email", p."email"),
  "telefone"          = COALESCE(cp."telefone", p."telefone"),
  "whatsapp"          = COALESCE(cp."whatsapp", p."whatsapp"),
  "identidade"        = COALESCE(cp."identidade", p."identidade"),
  "uf_identidade"     = COALESCE(cp."uf_identidade", p."uf_identidade"),
  "orgao_expedidor"   = COALESCE(cp."orgao_expedidor", p."orgao_expedidor"),
  "endereco"          = COALESCE(cp."endereco", p."endereco"),
  "bairro"            = COALESCE(cp."bairro", p."bairro"),
  "municipio"         = COALESCE(cp."municipio", p."municipio"),
  "uf"                = COALESCE(cp."uf", p."uf"),
  "cep"               = COALESCE(cp."cep", p."cep"),
  "profissao"         = COALESCE(cp."profissao", p."profissao"),
  "escolaridade"      = COALESCE(cp."escolaridade", p."escolaridade"),
  "nome_mae"          = COALESCE(cp."nome_mae", p."nome_mae"),
  "numero_carteira"   = COALESCE(cp."numero_carteira", p."numero_carteira"),
  "validade_carteira" = COALESCE(cp."validade_carteira", p."validade_carteira")
FROM "pacientes" AS p
WHERE p."id" = cp."paciente_id";

-- `pacientes.nome` é NOT NULL e todo vínculo referencia um paciente (FK): após o
-- backfill nenhum vínculo fica sem nome.
ALTER TABLE "clinica_paciente" ALTER COLUMN "nome" SET NOT NULL;

-- AlterTable: remove o consentimento global legado (descartado por decisão de negócio)
ALTER TABLE "pacientes" DROP COLUMN "termo_assinado";

-- CreateTable
CREATE TABLE "termos" (
    "id" TEXT NOT NULL,
    "tipo" "TipoTermo" NOT NULL,
    "titulo" TEXT NOT NULL,
    "descricao" TEXT,
    "conteudo" TEXT NOT NULL,
    "versao" INTEGER NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "termos_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "termos_versao_chk" CHECK ("versao" >= 1)
);

-- CreateTable
CREATE TABLE "assinaturas_termos" (
    "id" TEXT NOT NULL,
    "termo_id" TEXT NOT NULL,
    "paciente_id" TEXT,
    "clinica_id" TEXT,
    "usuario_id" TEXT,
    "clinica_solicitante_id" TEXT,
    "solicitado_por_usuario_id" TEXT,
    "token_hash" TEXT NOT NULL,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "utilizado_em" TIMESTAMP(3),
    "token_revogacao_hash" TEXT,
    "revogado_em" TIMESTAMP(3),
    "status" "StatusAssinaturaTermo" NOT NULL DEFAULT 'PENDENTE',
    "aceito_em" TIMESTAMP(3),
    "recusado_em" TIMESTAMP(3),
    "versao_termo" INTEGER NOT NULL,
    "conteudo_termo" TEXT NOT NULL,
    "tentativas_falhas" INTEGER NOT NULL DEFAULT 0,
    "ip_decisao" TEXT,
    "user_agent_decisao" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assinaturas_termos_pkey" PRIMARY KEY ("id"),
    -- Ao menos um signatário. A combinação válida para cada tipo de termo é
    -- validada no domínio (termo de compartilhamento: somente o paciente).
    CONSTRAINT "assinaturas_termos_destinatario_chk"
      CHECK (num_nonnulls("paciente_id", "clinica_id", "usuario_id") >= 1),
    -- Coerência entre o status e as datas da decisão (sem estados contraditórios).
    CONSTRAINT "assinaturas_termos_status_datas_chk" CHECK (
      (
        "status" IN ('PENDENTE', 'EXPIRADO')
        AND "utilizado_em" IS NULL AND "aceito_em" IS NULL
        AND "recusado_em" IS NULL AND "revogado_em" IS NULL
      )
      OR (
        "status" = 'ACEITO'
        AND "utilizado_em" IS NOT NULL AND "aceito_em" IS NOT NULL
        AND "recusado_em" IS NULL AND "revogado_em" IS NULL
      )
      OR (
        "status" = 'RECUSADO'
        AND "utilizado_em" IS NOT NULL AND "recusado_em" IS NOT NULL
        AND "aceito_em" IS NULL AND "revogado_em" IS NULL
      )
      OR (
        "status" = 'REVOGADO'
        AND "revogado_em" IS NOT NULL AND "recusado_em" IS NULL
        AND (
          ("aceito_em" IS NOT NULL AND "utilizado_em" IS NOT NULL)
          OR ("aceito_em" IS NULL AND "utilizado_em" IS NULL)
        )
      )
    ),
    -- O link de revogação só existe para um aceite.
    CONSTRAINT "assinaturas_termos_token_revogacao_chk"
      CHECK ("token_revogacao_hash" IS NULL OR "aceito_em" IS NOT NULL),
    CONSTRAINT "assinaturas_termos_tentativas_chk" CHECK ("tentativas_falhas" >= 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "termos_tipo_versao_key" ON "termos"("tipo", "versao");

-- CreateIndex
CREATE INDEX "termos_tipo_ativo_idx" ON "termos"("tipo", "ativo");

-- CreateIndex: no máximo UMA versão ativa por tipo de termo
CREATE UNIQUE INDEX "termos_tipo_ativo_key" ON "termos"("tipo") WHERE "ativo";

-- CreateIndex
CREATE UNIQUE INDEX "assinaturas_termos_token_hash_key" ON "assinaturas_termos"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "assinaturas_termos_token_revogacao_hash_key" ON "assinaturas_termos"("token_revogacao_hash");

-- CreateIndex
CREATE INDEX "assinaturas_termos_paciente_id_clinica_solicitante_id_statu_idx" ON "assinaturas_termos"("paciente_id", "clinica_solicitante_id", "status");

-- CreateIndex
CREATE INDEX "assinaturas_termos_termo_id_idx" ON "assinaturas_termos"("termo_id");

-- CreateIndex
CREATE INDEX "assinaturas_termos_clinica_id_idx" ON "assinaturas_termos"("clinica_id");

-- CreateIndex
CREATE INDEX "assinaturas_termos_usuario_id_idx" ON "assinaturas_termos"("usuario_id");

-- CreateIndex
CREATE INDEX "assinaturas_termos_clinica_solicitante_id_idx" ON "assinaturas_termos"("clinica_solicitante_id");

-- CreateIndex
CREATE INDEX "assinaturas_termos_solicitado_por_usuario_id_idx" ON "assinaturas_termos"("solicitado_por_usuario_id");

-- CreateIndex: no máximo UMA solicitação PENDENTE por termo + paciente + clínica
-- solicitante (duas solicitações simultâneas para o mesmo contexto: uma falha com P2002).
CREATE UNIQUE INDEX "assinaturas_termos_pendente_key"
  ON "assinaturas_termos"("termo_id", "paciente_id", "clinica_solicitante_id")
  WHERE "status" = 'PENDENTE';

-- AddForeignKey
ALTER TABLE "assinaturas_termos" ADD CONSTRAINT "assinaturas_termos_termo_id_fkey" FOREIGN KEY ("termo_id") REFERENCES "termos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_termos" ADD CONSTRAINT "assinaturas_termos_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "pacientes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_termos" ADD CONSTRAINT "assinaturas_termos_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_termos" ADD CONSTRAINT "assinaturas_termos_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_termos" ADD CONSTRAINT "assinaturas_termos_clinica_solicitante_id_fkey" FOREIGN KEY ("clinica_solicitante_id") REFERENCES "clinicas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_termos" ADD CONSTRAINT "assinaturas_termos_solicitado_por_usuario_id_fkey" FOREIGN KEY ("solicitado_por_usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed: versão 1 do termo de compartilhamento de dados do paciente.
INSERT INTO "termos" ("id", "tipo", "titulo", "descricao", "conteudo", "versao", "ativo", "atualizado_em")
VALUES (
  gen_random_uuid()::text,
  'COMPARTILHAMENTO_DE_DADOS_PACIENTE',
  'Termo de autorização de compartilhamento do histórico clínico',
  'Autoriza a clínica solicitante a consultar todo o histórico clínico do paciente registrado no NutriSaaS.',
  E'Ao aceitar este termo, você autoriza a clínica solicitante, identificada nesta página, a CONSULTAR todo o seu histórico clínico registrado no NutriSaaS, inclusive os registros feitos por OUTRAS clínicas em que você foi ou é atendido(a): avaliações e questionários, evoluções clínicas, medidas antropométricas, planos alimentares e exames.\n\n'
  || E'A autorização vale somente para a clínica solicitante. Outras clínicas continuam sem acesso aos registros que não produziram, a menos que você aceite um termo solicitado por cada uma delas.\n\n'
  || E'A clínica solicitante poderá apenas consultar esses registros: ela não pode alterar nem excluir registros feitos por outra clínica, e cada clínica continua responsável pelos próprios registros.\n\n'
  || E'Você pode recusar este termo sem prejuízo do seu atendimento: nesse caso, a clínica solicitante verá apenas o que ela mesma registrou.\n\n'
  || E'Você pode revogar esta autorização a qualquer momento pelo link de revogação enviado ao seu e-mail após o aceite. A revogação interrompe imediatamente o acesso da clínica solicitante aos registros de outras clínicas, sem apagar nenhum registro.',
  1,
  true,
  CURRENT_TIMESTAMP
);

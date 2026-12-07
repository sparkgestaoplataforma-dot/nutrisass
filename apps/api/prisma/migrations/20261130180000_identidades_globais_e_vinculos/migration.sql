-- =============================================================================
-- Identidades globais (Usuario, Paciente) + vínculos por clínica
-- (ClinicaUsuario, ClinicaPaciente) + clínica de origem e profissional
-- responsável nos registros clínicos.
--
-- Migração escrita à mão (a gerada automaticamente removeria as colunas antigas
-- ANTES de copiar os dados). Ordem segura:
--   0. pré-condições (interrompe sem alterar nada se houver CPF de paciente duplicado)
--   1. cria as estruturas novas
--   2. preenche vínculos e clínica de origem a partir das colunas antigas
--   3. aplica NOT NULL / unicidade / chaves estrangeiras
--   4. só então remove as colunas antigas
-- Toda a migração roda em uma única transação: falhou, nada é aplicado.
-- =============================================================================

BEGIN;

-- 0. Pré-condições -------------------------------------------------------------
-- O CPF passa a identificar o paciente globalmente (único quando preenchido).
-- Duplicados exigem decisão humana: a migração NÃO mescla nem apaga cadastros.
DO $$
DECLARE
  duplicados integer;
BEGIN
  SELECT count(*) INTO duplicados FROM (
    SELECT regexp_replace("cpf", '\D', '', 'g')
    FROM "pacientes"
    WHERE "cpf" IS NOT NULL AND btrim("cpf") <> ''
    GROUP BY 1
    HAVING count(*) > 1
  ) d;

  IF duplicados > 0 THEN
    RAISE EXCEPTION 'Migração interrompida: % CPF(s) de paciente duplicado(s). Resolva os duplicados antes de aplicar esta migração (nenhuma alteração foi feita).', duplicados;
  END IF;
END $$;

-- 1. Estruturas novas -------------------------------------------------------------
CREATE TYPE "StatusVinculo" AS ENUM ('ATIVO', 'INATIVO');

CREATE TABLE "clinica_usuario" (
    "id" TEXT NOT NULL,
    "clinica_id" TEXT NOT NULL,
    "usuario_id" TEXT NOT NULL,
    "perfil" "Perfil" NOT NULL,
    "status" "StatusVinculo" NOT NULL DEFAULT 'ATIVO',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clinica_usuario_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "clinica_paciente" (
    "id" TEXT NOT NULL,
    "clinica_id" TEXT NOT NULL,
    "paciente_id" TEXT NOT NULL,
    "convenio_id" TEXT,
    "status" "StatusVinculo" NOT NULL DEFAULT 'ATIVO',
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clinica_paciente_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "usuarios" ADD COLUMN "cpf" TEXT;

-- Colunas criadas como NULL para permitir o preenchimento a partir dos dados atuais.
ALTER TABLE "evolucoes_clinicas" ADD COLUMN "clinica_id" TEXT, ADD COLUMN "usuario_id" TEXT;
ALTER TABLE "medidas" ADD COLUMN "clinica_id" TEXT, ADD COLUMN "usuario_id" TEXT;
ALTER TABLE "solicitacoes_exames" ADD COLUMN "clinica_id" TEXT, ADD COLUMN "usuario_id" TEXT;

-- 2. Preenchimento a partir das colunas antigas ------------------------------------
-- Cada usuário atual vira identidade global com um vínculo ATIVO, com o mesmo perfil,
-- na clínica a que pertencia.
INSERT INTO "clinica_usuario" ("id", "clinica_id", "usuario_id", "perfil", "status", "criado_em", "atualizado_em")
SELECT gen_random_uuid()::text, u."clinica_id", u."id", u."perfil", 'ATIVO', u."criado_em", CURRENT_TIMESTAMP
FROM "usuarios" u;

-- Cada paciente atual vira identidade global com um vínculo ATIVO na clínica a que
-- pertencia; o convênio passa para o vínculo.
INSERT INTO "clinica_paciente" ("id", "clinica_id", "paciente_id", "convenio_id", "status", "criado_em", "atualizado_em")
SELECT gen_random_uuid()::text, p."clinica_id", p."id", p."convenio_id", 'ATIVO', p."criado_em", CURRENT_TIMESTAMP
FROM "pacientes" p;

-- Registros clínicos recebem a clínica de origem: a clínica do paciente na época.
-- O profissional responsável não existia antes: permanece NULL nos registros antigos.
UPDATE "evolucoes_clinicas" e SET "clinica_id" = p."clinica_id" FROM "pacientes" p WHERE p."id" = e."paciente_id";
UPDATE "medidas" m SET "clinica_id" = p."clinica_id" FROM "pacientes" p WHERE p."id" = m."paciente_id";
UPDATE "solicitacoes_exames" s SET "clinica_id" = p."clinica_id" FROM "pacientes" p WHERE p."id" = s."paciente_id";

-- CPF do paciente: somente dígitos; vazio vira NULL (unicidade vale apenas quando preenchido).
UPDATE "pacientes" SET "cpf" = NULLIF(regexp_replace("cpf", '\D', '', 'g'), '') WHERE "cpf" IS NOT NULL;

-- 3. Restrições -------------------------------------------------------------------
ALTER TABLE "evolucoes_clinicas" ALTER COLUMN "clinica_id" SET NOT NULL;
ALTER TABLE "medidas" ALTER COLUMN "clinica_id" SET NOT NULL;
ALTER TABLE "solicitacoes_exames" ALTER COLUMN "clinica_id" SET NOT NULL;

CREATE INDEX "clinica_usuario_clinica_id_idx" ON "clinica_usuario"("clinica_id");
CREATE INDEX "clinica_usuario_usuario_id_idx" ON "clinica_usuario"("usuario_id");
CREATE UNIQUE INDEX "clinica_usuario_clinica_id_usuario_id_key" ON "clinica_usuario"("clinica_id", "usuario_id");

CREATE INDEX "clinica_paciente_clinica_id_idx" ON "clinica_paciente"("clinica_id");
CREATE INDEX "clinica_paciente_paciente_id_idx" ON "clinica_paciente"("paciente_id");
CREATE INDEX "clinica_paciente_convenio_id_idx" ON "clinica_paciente"("convenio_id");
CREATE UNIQUE INDEX "clinica_paciente_clinica_id_paciente_id_key" ON "clinica_paciente"("clinica_id", "paciente_id");

CREATE UNIQUE INDEX "usuarios_cpf_key" ON "usuarios"("cpf");
CREATE UNIQUE INDEX "pacientes_cpf_key" ON "pacientes"("cpf");

CREATE INDEX "evolucoes_clinicas_clinica_id_idx" ON "evolucoes_clinicas"("clinica_id");
CREATE INDEX "evolucoes_clinicas_usuario_id_idx" ON "evolucoes_clinicas"("usuario_id");
CREATE INDEX "medidas_clinica_id_idx" ON "medidas"("clinica_id");
CREATE INDEX "medidas_usuario_id_idx" ON "medidas"("usuario_id");
CREATE INDEX "solicitacoes_exames_clinica_id_idx" ON "solicitacoes_exames"("clinica_id");
CREATE INDEX "solicitacoes_exames_usuario_id_idx" ON "solicitacoes_exames"("usuario_id");

ALTER TABLE "clinica_usuario" ADD CONSTRAINT "clinica_usuario_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "clinica_usuario" ADD CONSTRAINT "clinica_usuario_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "clinica_paciente" ADD CONSTRAINT "clinica_paciente_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "clinica_paciente" ADD CONSTRAINT "clinica_paciente_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "pacientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "clinica_paciente" ADD CONSTRAINT "clinica_paciente_convenio_id_fkey" FOREIGN KEY ("convenio_id") REFERENCES "convenios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "evolucoes_clinicas" ADD CONSTRAINT "evolucoes_clinicas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "evolucoes_clinicas" ADD CONSTRAINT "evolucoes_clinicas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "medidas" ADD CONSTRAINT "medidas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "medidas" ADD CONSTRAINT "medidas_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "solicitacoes_exames" ADD CONSTRAINT "solicitacoes_exames_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "solicitacoes_exames" ADD CONSTRAINT "solicitacoes_exames_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Remoção das colunas antigas (dados já preservados nos vínculos) ------------------
ALTER TABLE "usuarios" DROP CONSTRAINT "usuarios_clinica_id_fkey";
ALTER TABLE "pacientes" DROP CONSTRAINT "pacientes_clinica_id_fkey";
ALTER TABLE "pacientes" DROP CONSTRAINT "pacientes_convenio_id_fkey";
DROP INDEX "usuarios_clinica_id_idx";
DROP INDEX "pacientes_clinica_id_idx";
ALTER TABLE "usuarios" DROP COLUMN "clinica_id", DROP COLUMN "perfil";
ALTER TABLE "pacientes" DROP COLUMN "clinica_id", DROP COLUMN "convenio_id";

COMMIT;

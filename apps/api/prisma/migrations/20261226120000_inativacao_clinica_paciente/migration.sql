-- SAASN-241: data de encerramento do vínculo do paciente, início da carência de 30 dias para
-- liberar a vaga de alimento presa em plano de paciente inativo.

-- AlterTable
ALTER TABLE "clinica_paciente" ADD COLUMN     "inativado_em" TIMESTAMP(3);

-- A data real dos vínculos já encerrados não foi guardada: a carência deles começa agora.
UPDATE "clinica_paciente"
   SET "inativado_em" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
 WHERE "status" = 'INATIVO';

-- A data anda junto com o status, como em "clinica_usuario" (o Prisma não modela CHECK).
ALTER TABLE "clinica_paciente" ADD CONSTRAINT "clinica_paciente_inativacao_chk" CHECK (
  ("status" = 'ATIVO' AND "inativado_em" IS NULL)
  OR ("status" = 'INATIVO' AND "inativado_em" IS NOT NULL)
);

-- SAASN-254: período de adaptação de 60 dias quando a redução de assentos não foi causada pela clínica.

-- CreateEnum
CREATE TYPE "DesfechoAdaptacao" AS ENUM ('REGULARIZADO', 'DOWNGRADE_APLICADO');

-- CreateTable
CREATE TABLE "periodos_adaptacao_clinicas" (
    "id" TEXT NOT NULL,
    "clinica_id" TEXT NOT NULL,
    "inicio_em" TIMESTAMP(3) NOT NULL,
    "fim_em" TIMESTAMP(3) NOT NULL,
    "encerrado_em" TIMESTAMP(3),
    "desfecho" "DesfechoAdaptacao",
    "aviso_inicio_em" TIMESTAMP(3),
    "aviso_30_em" TIMESTAMP(3),
    "aviso_7_em" TIMESTAMP(3),
    "aviso_1_em" TIMESTAMP(3),

    CONSTRAINT "periodos_adaptacao_clinicas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "periodos_adaptacao_clinicas_clinica_id_idx" ON "periodos_adaptacao_clinicas"("clinica_id");

-- AddForeignKey
ALTER TABLE "periodos_adaptacao_clinicas" ADD CONSTRAINT "periodos_adaptacao_clinicas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- O Prisma não expressa índice parcial nem CHECK no schema.
CREATE UNIQUE INDEX "periodos_adaptacao_clinicas_aberto_key" ON "periodos_adaptacao_clinicas"("clinica_id") WHERE "encerrado_em" IS NULL;

ALTER TABLE "periodos_adaptacao_clinicas" ADD CONSTRAINT "periodos_adaptacao_clinicas_encerramento_chk"
  CHECK (("encerrado_em" IS NULL) = ("desfecho" IS NULL));

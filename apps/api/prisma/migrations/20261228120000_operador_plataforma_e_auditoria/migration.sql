-- SAASN-238: operadores do painel /backoffice, auditoria das ações deles e autor da cortesia.

-- CreateTable
CREATE TABLE "operadores_plataforma" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "senha" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "versao_sessao" INTEGER NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operadores_plataforma_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backoffice_audit_logs" (
    "id" TEXT NOT NULL,
    "operador_id" TEXT NOT NULL,
    "acao" TEXT NOT NULL,
    "alvo_tipo" TEXT NOT NULL,
    "alvo_id" TEXT,
    "detalhes_json" JSONB,
    "ip" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backoffice_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "operadores_plataforma_email_key" ON "operadores_plataforma"("email");

-- CreateIndex
CREATE INDEX "backoffice_audit_logs_operador_id_criado_em_idx" ON "backoffice_audit_logs"("operador_id", "criado_em");

-- CreateIndex
CREATE INDEX "backoffice_audit_logs_alvo_tipo_alvo_id_idx" ON "backoffice_audit_logs"("alvo_tipo", "alvo_id");

-- CreateIndex
CREATE INDEX "cortesias_clinicas_criado_por_operador_id_idx" ON "cortesias_clinicas"("criado_por_operador_id");

-- Ainda não existe nenhum operador: qualquer valor já gravado é órfão e impediria criar a FK.
UPDATE "cortesias_clinicas" AS c
   SET "criado_por_operador_id" = NULL
 WHERE c."criado_por_operador_id" IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM "operadores_plataforma" AS o WHERE o."id" = c."criado_por_operador_id");

-- AddForeignKey
ALTER TABLE "cortesias_clinicas" ADD CONSTRAINT "cortesias_clinicas_criado_por_operador_id_fkey" FOREIGN KEY ("criado_por_operador_id") REFERENCES "operadores_plataforma"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backoffice_audit_logs" ADD CONSTRAINT "backoffice_audit_logs_operador_id_fkey" FOREIGN KEY ("operador_id") REFERENCES "operadores_plataforma"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


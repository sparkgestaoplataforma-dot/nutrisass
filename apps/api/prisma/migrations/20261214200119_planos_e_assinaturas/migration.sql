-- CreateEnum
CREATE TYPE "StatusAssinatura" AS ENUM ('GRATUITO', 'ATIVA', 'EM_TOLERANCIA', 'CANCELAMENTO_AGENDADO');

-- CreateEnum
CREATE TYPE "MotivoInativacao" AS ENUM ('MANUAL', 'DOWNGRADE_PLANO');

-- CreateEnum
CREATE TYPE "StatusFatura" AS ENUM ('ABERTA', 'PAGA', 'VENCIDA', 'CANCELADA');

-- AlterTable
ALTER TABLE "clinica_usuario" ADD COLUMN     "inativado_em" TIMESTAMP(3),
ADD COLUMN     "motivo_inativacao" "MotivoInativacao";

-- CreateTable
CREATE TABLE "planos" (
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "preco_centavos" INTEGER NOT NULL,
    "ordem_exibicao" INTEGER NOT NULL,
    "destaque_ancora" BOOLEAN NOT NULL DEFAULT false,
    "cotas_json" JSONB NOT NULL,
    "recursos_json" JSONB NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "planos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adicionais" (
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "preco_centavos" INTEGER NOT NULL,
    "multiplicavel" BOOLEAN NOT NULL DEFAULT false,
    "efeito_json" JSONB NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "adicionais_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assinaturas_clinicas" (
    "id" TEXT NOT NULL,
    "clinica_id" TEXT NOT NULL,
    "plano_id" TEXT NOT NULL,
    "preco_contratado_centavos" INTEGER NOT NULL,
    "status" "StatusAssinatura" NOT NULL DEFAULT 'GRATUITO',
    "dia_vencimento" INTEGER,
    "inicio_ciclo_atual" TIMESTAMP(3),
    "fim_ciclo_atual" TIMESTAMP(3),
    "tolerancia_ate" TIMESTAMP(3),
    "gateway_provedor" TEXT,
    "gateway_cliente_id" TEXT,
    "gateway_assinatura_id" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assinaturas_clinicas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assinaturas_adicionais" (
    "id" TEXT NOT NULL,
    "assinatura_id" TEXT NOT NULL,
    "adicional_id" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL DEFAULT 1,
    "preco_unitario_contratado_centavos" INTEGER NOT NULL,
    "remover_no_fim_do_ciclo" BOOLEAN NOT NULL DEFAULT false,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assinaturas_adicionais_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cortesias_clinicas" (
    "id" TEXT NOT NULL,
    "clinica_id" TEXT NOT NULL,
    "cotas_json" JSONB,
    "recursos_json" JSONB,
    "motivo" TEXT NOT NULL,
    "valido_ate" TIMESTAMP(3),
    "criado_por_operador_id" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cortesias_clinicas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faturas" (
    "id" TEXT NOT NULL,
    "clinica_id" TEXT NOT NULL,
    "assinatura_id" TEXT NOT NULL,
    "competencia" TEXT NOT NULL,
    "valor_total_centavos" INTEGER NOT NULL,
    "status" "StatusFatura" NOT NULL,
    "vencimento" TIMESTAMP(3) NOT NULL,
    "paga_em" TIMESTAMP(3),
    "gateway_fatura_id" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "faturas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "faturas_itens" (
    "id" TEXT NOT NULL,
    "fatura_id" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "valor_unitario_centavos" INTEGER NOT NULL,
    "valor_total_centavos" INTEGER NOT NULL,
    "pro_rata" BOOLEAN NOT NULL DEFAULT false,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "faturas_itens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "planos_codigo_key" ON "planos"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "adicionais_codigo_key" ON "adicionais"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "assinaturas_clinicas_clinica_id_key" ON "assinaturas_clinicas"("clinica_id");

-- CreateIndex
CREATE UNIQUE INDEX "assinaturas_clinicas_gateway_assinatura_id_key" ON "assinaturas_clinicas"("gateway_assinatura_id");

-- CreateIndex
CREATE INDEX "assinaturas_clinicas_plano_id_idx" ON "assinaturas_clinicas"("plano_id");

-- CreateIndex
CREATE UNIQUE INDEX "assinaturas_clinicas_id_clinica_id_key" ON "assinaturas_clinicas"("id", "clinica_id");

-- CreateIndex
CREATE INDEX "assinaturas_adicionais_adicional_id_idx" ON "assinaturas_adicionais"("adicional_id");

-- CreateIndex
CREATE UNIQUE INDEX "assinaturas_adicionais_assinatura_id_adicional_id_key" ON "assinaturas_adicionais"("assinatura_id", "adicional_id");

-- CreateIndex
CREATE INDEX "cortesias_clinicas_clinica_id_idx" ON "cortesias_clinicas"("clinica_id");

-- CreateIndex
CREATE UNIQUE INDEX "faturas_gateway_fatura_id_key" ON "faturas"("gateway_fatura_id");

-- CreateIndex
CREATE INDEX "faturas_clinica_id_idx" ON "faturas"("clinica_id");

-- CreateIndex
CREATE INDEX "faturas_assinatura_id_idx" ON "faturas"("assinatura_id");

-- CreateIndex
CREATE INDEX "faturas_itens_fatura_id_idx" ON "faturas_itens"("fatura_id");

-- AddForeignKey
ALTER TABLE "assinaturas_clinicas" ADD CONSTRAINT "assinaturas_clinicas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_clinicas" ADD CONSTRAINT "assinaturas_clinicas_plano_id_fkey" FOREIGN KEY ("plano_id") REFERENCES "planos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_adicionais" ADD CONSTRAINT "assinaturas_adicionais_assinatura_id_fkey" FOREIGN KEY ("assinatura_id") REFERENCES "assinaturas_clinicas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assinaturas_adicionais" ADD CONSTRAINT "assinaturas_adicionais_adicional_id_fkey" FOREIGN KEY ("adicional_id") REFERENCES "adicionais"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cortesias_clinicas" ADD CONSTRAINT "cortesias_clinicas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "faturas" ADD CONSTRAINT "faturas_clinica_id_fkey" FOREIGN KEY ("clinica_id") REFERENCES "clinicas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "faturas" ADD CONSTRAINT "faturas_assinatura_id_clinica_id_fkey" FOREIGN KEY ("assinatura_id", "clinica_id") REFERENCES "assinaturas_clinicas"("id", "clinica_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "faturas_itens" ADD CONSTRAINT "faturas_itens_fatura_id_fkey" FOREIGN KEY ("fatura_id") REFERENCES "faturas"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Vínculos já inativos antes desta migration vieram todos da exclusão manual na gestão
-- de usuários (o rebaixamento de plano ainda não existia): recebem MANUAL e a última
-- atualização como data da inativação. A partir daqui, motivo e data andam junto com o
-- status: preenchidos quando INATIVO e nulos quando ATIVO.
UPDATE "clinica_usuario"
   SET "motivo_inativacao" = 'MANUAL', "inativado_em" = "atualizado_em"
 WHERE "status" = 'INATIVO';

ALTER TABLE "clinica_usuario" ADD CONSTRAINT "clinica_usuario_inativacao_chk" CHECK (
  ("status" = 'ATIVO' AND "motivo_inativacao" IS NULL AND "inativado_em" IS NULL)
  OR ("status" = 'INATIVO' AND "motivo_inativacao" IS NOT NULL AND "inativado_em" IS NOT NULL)
);

-- Assinatura em tolerância precisa dizer até quando.
ALTER TABLE "assinaturas_clinicas" ADD CONSTRAINT "assinaturas_clinicas_tolerancia_chk" CHECK ("status" <> 'EM_TOLERANCIA' OR "tolerancia_ate" IS NOT NULL);
-- Proteções de domínio (o Prisma não modela CHECK): valores em centavos nunca
-- negativos, quantidades positivas, vencimento entre os dias 1 e 28 e competência
-- no formato AAAA-MM.
ALTER TABLE "planos" ADD CONSTRAINT "planos_preco_chk" CHECK ("preco_centavos" >= 0);
ALTER TABLE "adicionais" ADD CONSTRAINT "adicionais_preco_chk" CHECK ("preco_centavos" >= 0);
ALTER TABLE "assinaturas_clinicas" ADD CONSTRAINT "assinaturas_clinicas_preco_chk" CHECK ("preco_contratado_centavos" >= 0);
ALTER TABLE "assinaturas_clinicas" ADD CONSTRAINT "assinaturas_clinicas_dia_vencimento_chk" CHECK ("dia_vencimento" IS NULL OR "dia_vencimento" BETWEEN 1 AND 28);
ALTER TABLE "assinaturas_adicionais" ADD CONSTRAINT "assinaturas_adicionais_quantidade_chk" CHECK ("quantidade" >= 1);
ALTER TABLE "assinaturas_adicionais" ADD CONSTRAINT "assinaturas_adicionais_preco_chk" CHECK ("preco_unitario_contratado_centavos" >= 0);
ALTER TABLE "faturas" ADD CONSTRAINT "faturas_valor_chk" CHECK ("valor_total_centavos" >= 0);
ALTER TABLE "faturas" ADD CONSTRAINT "faturas_competencia_chk" CHECK ("competencia" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "faturas_itens" ADD CONSTRAINT "faturas_itens_quantidade_chk" CHECK ("quantidade" >= 1);
ALTER TABLE "faturas_itens" ADD CONSTRAINT "faturas_itens_valores_chk" CHECK ("valor_unitario_centavos" >= 0 AND "valor_total_centavos" >= 0);

-- Catálogo inicial (plano mestre, seções 1.2 e 1.3). Os JSONs seguem os schemas
-- de @nutricao/shared e são conferidos por src/test/catalogo-limites.spec.ts.
-- Ordem das cotas: profissionais clínicos, secretárias, templates de plano,
-- questionários e alimentos próprios; null = ilimitado.
-- Os adicionais ficam desativados e com preço provisório 0 até a decisão A2
-- (preços) e o gateway de pagamento (Fase 4).
INSERT INTO "planos" ("id", "codigo", "nome", "descricao", "preco_centavos", "ordem_exibicao", "destaque_ancora", "cotas_json", "recursos_json", "ativo", "atualizado_em") VALUES
  (gen_random_uuid()::text, 'GRATUITO', 'Gratuito', 'Para começar: 1 profissional, 1 secretária e limites nos cadastros próprios.', 0, 1, false, '{"max_profissionais_clinicos": 1, "max_secretarias": 1, "max_templates_plano": 2, "max_questionarios": 1, "max_alimentos_custom": 10}'::jsonb, '{"relatorios_completos": false}'::jsonb, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'PLUS', 'Plus', 'Para o profissional autônomo: templates, questionários, alimentos próprios e relatórios sem limite.', 3990, 2, false, '{"max_profissionais_clinicos": 1, "max_secretarias": 1, "max_templates_plano": null, "max_questionarios": null, "max_alimentos_custom": null}'::jsonb, '{"relatorios_completos": true}'::jsonb, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'PRO', 'Pro', 'Para clínicas: até 5 profissionais e 3 secretárias, tudo ilimitado e os módulos novos incluídos.', 10990, 3, true, '{"max_profissionais_clinicos": 5, "max_secretarias": 3, "max_templates_plano": null, "max_questionarios": null, "max_alimentos_custom": null}'::jsonb, '{"relatorios_completos": true}'::jsonb, true, CURRENT_TIMESTAMP)
ON CONFLICT ("codigo") DO NOTHING;

INSERT INTO "adicionais" ("id", "codigo", "nome", "descricao", "preco_centavos", "multiplicavel", "efeito_json", "ativo", "atualizado_em") VALUES
  (gen_random_uuid()::text, 'PACOTE_PROFISSIONAIS', 'Pacote de profissionais', '+5 profissionais clínicos por pacote.', 0, true, '{"tipo": "PACOTE_COTA", "cota": "max_profissionais_clinicos", "incremento": 5}'::jsonb, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'PACOTE_SECRETARIAS', 'Pacote de secretárias', '+5 secretárias por pacote.', 0, true, '{"tipo": "PACOTE_COTA", "cota": "max_secretarias", "incremento": 5}'::jsonb, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'TEMPLATES_ILIMITADOS', 'Templates ilimitados', 'Templates de plano alimentar sem limite.', 0, false, '{"tipo": "COTA_ILIMITADA", "cota": "max_templates_plano"}'::jsonb, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'QUESTIONARIOS_ILIMITADOS', 'Questionários ilimitados', 'Questionários personalizados sem limite.', 0, false, '{"tipo": "COTA_ILIMITADA", "cota": "max_questionarios"}'::jsonb, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'ALIMENTOS_ILIMITADOS', 'Alimentos ilimitados', 'Alimentos próprios da clínica sem limite.', 0, false, '{"tipo": "COTA_ILIMITADA", "cota": "max_alimentos_custom"}'::jsonb, false, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'RELATORIOS_COMPLETOS', 'Relatórios completos', 'Relatórios gerenciais completos e impressão.', 0, false, '{"tipo": "LIBERA_RECURSO", "recurso": "relatorios_completos"}'::jsonb, false, CURRENT_TIMESTAMP)
ON CONFLICT ("codigo") DO NOTHING;

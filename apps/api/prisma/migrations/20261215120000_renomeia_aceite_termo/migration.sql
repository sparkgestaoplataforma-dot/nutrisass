-- Renomeia o aceite do termo de compartilhamento (SAASN-205, absorve a SAASN-203):
-- "assinatura" passa a significar só a relação comercial da clínica (`AssinaturaClinica`).
--
-- Só renomes: nenhuma linha é copiada, apagada ou recriada, então os aceites existentes,
-- os tokens e o histórico de decisões continuam os mesmos. Os nomes novos são os que o
-- Prisma gera para o model `AceiteTermo` (`@@map("aceites_termos")`), mais as CHECK
-- constraints e o índice parcial criados à mão em
-- `20261202120000_ficha_clinica_e_termos_consentimento`.

-- Enum
ALTER TYPE "StatusAssinaturaTermo" RENAME TO "StatusAceiteTermo";

-- Tabela
ALTER TABLE "assinaturas_termos" RENAME TO "aceites_termos";

-- Chave primária
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_pkey" TO "aceites_termos_pkey";

-- CHECK constraints
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_destinatario_chk" TO "aceites_termos_destinatario_chk";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_status_datas_chk" TO "aceites_termos_status_datas_chk";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_token_revogacao_chk" TO "aceites_termos_token_revogacao_chk";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_tentativas_chk" TO "aceites_termos_tentativas_chk";

-- Chaves estrangeiras
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_termo_id_fkey" TO "aceites_termos_termo_id_fkey";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_paciente_id_fkey" TO "aceites_termos_paciente_id_fkey";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_clinica_id_fkey" TO "aceites_termos_clinica_id_fkey";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_usuario_id_fkey" TO "aceites_termos_usuario_id_fkey";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_clinica_solicitante_id_fkey" TO "aceites_termos_clinica_solicitante_id_fkey";
ALTER TABLE "aceites_termos" RENAME CONSTRAINT "assinaturas_termos_solicitado_por_usuario_id_fkey" TO "aceites_termos_solicitado_por_usuario_id_fkey";

-- Índices únicos
ALTER INDEX "assinaturas_termos_token_hash_key" RENAME TO "aceites_termos_token_hash_key";
ALTER INDEX "assinaturas_termos_token_revogacao_hash_key" RENAME TO "aceites_termos_token_revogacao_hash_key";
ALTER INDEX "assinaturas_termos_pendente_key" RENAME TO "aceites_termos_pendente_key";

-- Índices. O primeiro tinha sido truncado em 63 caracteres ("..._statu_idx"); com o
-- prefixo mais curto o nome completo cabe e é o que o Prisma espera.
ALTER INDEX "assinaturas_termos_paciente_id_clinica_solicitante_id_statu_idx" RENAME TO "aceites_termos_paciente_id_clinica_solicitante_id_status_idx";
ALTER INDEX "assinaturas_termos_termo_id_idx" RENAME TO "aceites_termos_termo_id_idx";
ALTER INDEX "assinaturas_termos_clinica_id_idx" RENAME TO "aceites_termos_clinica_id_idx";
ALTER INDEX "assinaturas_termos_usuario_id_idx" RENAME TO "aceites_termos_usuario_id_idx";
ALTER INDEX "assinaturas_termos_clinica_solicitante_id_idx" RENAME TO "aceites_termos_clinica_solicitante_id_idx";
ALTER INDEX "assinaturas_termos_solicitado_por_usuario_id_idx" RENAME TO "aceites_termos_solicitado_por_usuario_id_idx";

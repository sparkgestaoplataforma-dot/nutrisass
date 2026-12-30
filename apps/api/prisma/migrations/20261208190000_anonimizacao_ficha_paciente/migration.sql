-- SAASN-195: auditoria da anonimização da ficha do paciente (LGPD art. 18, VI).

-- AlterTable
ALTER TABLE "clinica_paciente" ADD COLUMN     "anonimizado_em" TIMESTAMP(3),
ADD COLUMN     "anonimizado_por_usuario_id" TEXT;

-- AddForeignKey
ALTER TABLE "clinica_paciente" ADD CONSTRAINT "clinica_paciente_anonimizado_por_usuario_id_fkey" FOREIGN KEY ("anonimizado_por_usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

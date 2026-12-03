-- DropForeignKey
ALTER TABLE "planos_alimentares" DROP CONSTRAINT "planos_alimentares_paciente_id_fkey";

-- AddForeignKey
ALTER TABLE "planos_alimentares" ADD CONSTRAINT "planos_alimentares_paciente_id_fkey" FOREIGN KEY ("paciente_id") REFERENCES "pacientes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

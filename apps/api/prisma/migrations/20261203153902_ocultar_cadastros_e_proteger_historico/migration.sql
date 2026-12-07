-- DropForeignKey
ALTER TABLE "agendamentos" DROP CONSTRAINT "agendamentos_convenio_id_fkey";

-- DropForeignKey
ALTER TABLE "clinica_paciente" DROP CONSTRAINT "clinica_paciente_convenio_id_fkey";

-- DropForeignKey
ALTER TABLE "planos_alimentos" DROP CONSTRAINT "planos_alimentos_alimento_id_fkey";

-- DropForeignKey
ALTER TABLE "planos_alimentos" DROP CONSTRAINT "planos_alimentos_medida_caseira_id_fkey";

-- AlterTable
ALTER TABLE "alimentos" ADD COLUMN     "ativo" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "convenios" ADD COLUMN     "ativo" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "exames_base" ADD COLUMN     "ativo" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "medidas_caseiras" ADD COLUMN     "ativo" BOOLEAN NOT NULL DEFAULT true;

-- AddForeignKey
ALTER TABLE "clinica_paciente" ADD CONSTRAINT "clinica_paciente_convenio_id_fkey" FOREIGN KEY ("convenio_id") REFERENCES "convenios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos" ADD CONSTRAINT "agendamentos_convenio_id_fkey" FOREIGN KEY ("convenio_id") REFERENCES "convenios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planos_alimentos" ADD CONSTRAINT "planos_alimentos_alimento_id_fkey" FOREIGN KEY ("alimento_id") REFERENCES "alimentos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "planos_alimentos" ADD CONSTRAINT "planos_alimentos_medida_caseira_id_fkey" FOREIGN KEY ("medida_caseira_id") REFERENCES "medidas_caseiras"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

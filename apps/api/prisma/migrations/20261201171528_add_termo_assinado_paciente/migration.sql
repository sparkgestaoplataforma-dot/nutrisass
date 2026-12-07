-- Consentimento GLOBAL do paciente para que as clínicas às quais está vinculado
-- consultem (somente leitura) o histórico clínico registrado em outras clínicas.
-- Migração aditiva e não destrutiva: pacientes existentes ficam com false
-- (não autorizado) até aceitarem o termo no questionário.

-- AlterTable
ALTER TABLE "pacientes" ADD COLUMN     "termo_assinado" BOOLEAN NOT NULL DEFAULT false;

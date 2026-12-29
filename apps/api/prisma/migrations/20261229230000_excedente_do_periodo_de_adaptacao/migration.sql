-- SAASN-256: último excedente visto em cada categoria. Se crescer com o prazo aberto, os 60 dias e os
-- avisos recomeçam. Período já aberto fica com 0 e recomeça na primeira avaliação.

-- AlterTable
ALTER TABLE "periodos_adaptacao_clinicas" ADD COLUMN     "profissionais_excedentes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "secretarias_excedentes" INTEGER NOT NULL DEFAULT 0;

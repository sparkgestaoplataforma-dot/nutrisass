-- SAASN-256: limites de assento vistos na última avaliação (NULL = ilimitado). Se caírem com o prazo
-- aberto e ainda houver excedente, os 60 dias e os avisos recomeçam. Período já aberto fica com NULL e
-- recomeça na primeira avaliação.

-- AlterTable
ALTER TABLE "periodos_adaptacao_clinicas" ADD COLUMN     "limite_profissionais" INTEGER,
ADD COLUMN     "limite_secretarias" INTEGER;

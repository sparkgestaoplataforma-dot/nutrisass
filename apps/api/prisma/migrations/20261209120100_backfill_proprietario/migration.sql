-- SAASN-200: toda clínica passa a ter exatamente um vínculo PROPRIETARIO.
--
-- Backfill (não há clínicas em produção; vale para o dev e o seed): em cada clínica,
-- o vínculo ATIVO clínico mais antigo vira PROPRIETARIO, dando preferência ao ADMIN.
-- - Modo CLINICA: o ADMIN ATIVO mais antigo (se não houver ADMIN ativo, a
--   NUTRICIONISTA ativa mais antiga).
-- - Modo AUTONOMO: o único vínculo ATIVO (NUTRICIONISTA).
-- SECRETARIA nunca vira proprietária: o proprietário é profissional clínico. Uma
-- clínica sem nenhum ADMIN/NUTRICIONISTA ativo fica sem proprietário e aparece na
-- conferência abaixo (não existe no seed).
UPDATE "clinica_usuario" AS cu
SET "perfil" = 'PROPRIETARIO',
    "atualizado_em" = CURRENT_TIMESTAMP
FROM (
  SELECT DISTINCT ON (v."clinica_id") v."id"
  FROM "clinica_usuario" AS v
  WHERE v."status" = 'ATIVO'
    AND v."perfil" IN ('ADMIN', 'NUTRICIONISTA')
  ORDER BY v."clinica_id", (v."perfil" = 'ADMIN') DESC, v."criado_em" ASC, v."id" ASC
) AS escolhido
WHERE cu."id" = escolhido."id";

-- Exatamente um PROPRIETARIO por clínica. O Prisma não representa índice parcial
-- no schema.prisma (ver o comentário do model ClinicaUsuario).
CREATE UNIQUE INDEX "clinica_usuario_um_proprietario"
  ON "clinica_usuario" ("clinica_id")
  WHERE "perfil" = 'PROPRIETARIO';

-- Conferência (deve voltar vazia):
--   SELECT c."id" FROM "clinicas" c
--   WHERE NOT EXISTS (
--     SELECT 1 FROM "clinica_usuario" cu
--     WHERE cu."clinica_id" = c."id" AND cu."perfil" = 'PROPRIETARIO'
--   );

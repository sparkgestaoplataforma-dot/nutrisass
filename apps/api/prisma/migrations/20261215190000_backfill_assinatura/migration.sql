-- SAASN-206: toda clínica passa a ter exatamente uma AssinaturaClinica.
--
-- Backfill (não há clínicas em produção; vale para o dev): cada clínica sem assinatura
-- recebe a do plano GRATUITO, com preço contratado 0. As clínicas novas recebem a
-- assinatura na mesma transação que as cria (`criarAssinaturaPadrao`), e o seed cria a
-- das clínicas demo, que nascem depois das migrations.

-- O plano GRATUITO vem do catálogo inserido pela migration 20261214200119_planos_e_assinaturas.
-- Sem ele, o INSERT abaixo não faria nada e deixaria clínicas sem assinatura em silêncio.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "clinicas")
     AND NOT EXISTS (SELECT 1 FROM "planos" WHERE "codigo" = 'GRATUITO') THEN
    RAISE EXCEPTION 'Backfill de assinaturas: plano GRATUITO não encontrado no catálogo';
  END IF;
END $$;

INSERT INTO "assinaturas_clinicas" ("id", "clinica_id", "plano_id", "preco_contratado_centavos", "status", "atualizado_em")
SELECT gen_random_uuid()::text, c."id", p."id", 0, 'GRATUITO'::"StatusAssinatura", CURRENT_TIMESTAMP
FROM "clinicas" AS c
CROSS JOIN "planos" AS p
WHERE p."codigo" = 'GRATUITO'
  AND NOT EXISTS (
    SELECT 1 FROM "assinaturas_clinicas" AS a WHERE a."clinica_id" = c."id"
  );

-- Conferência (deve voltar 0):
--   SELECT count(*) FROM "clinicas" c
--   LEFT JOIN "assinaturas_clinicas" a ON a."clinica_id" = c."id"
--   WHERE a."id" IS NULL;

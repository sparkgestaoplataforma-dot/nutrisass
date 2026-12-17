-- SAASN-208: o questionário padrão criado no onboarding ocupa a cota `max_questionarios`.
-- O Gratuito passa de 1 para 2 (o padrão + 1 questionário próprio), decisão do PR #49.
-- A migration do catálogo (20261214200119) já foi aplicada e não é editada. Só o valor
-- original (1) é trocado: um valor já ajustado pelo operador fica como está.
UPDATE "planos"
SET "cotas_json" = jsonb_set("cotas_json", '{max_questionarios}', '2'::jsonb), "atualizado_em" = CURRENT_TIMESTAMP
WHERE "codigo" = 'GRATUITO' AND "cotas_json" -> 'max_questionarios' = '1'::jsonb;

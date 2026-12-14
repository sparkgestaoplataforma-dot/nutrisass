-- SAASN-195 (revisão do PR #35): a identidade global `pacientes` deixa de guardar a
-- cópia da ficha cadastral. Esses campos eram só "compatibilidade" (regra 02): a ficha
-- de cada clínica, fonte de verdade, está em `clinica_paciente` desde o backfill da
-- migration 20261202120000_ficha_clinica_e_termos_consentimento. Manter a cópia
-- deixava nome, contatos, endereço e documentos de uma ficha anonimizada a pedido do
-- titular (LGPD art. 18, VI). Ficam em `pacientes`: cpf, sexo, data_nascimento e o
-- email de identidade.

-- Trava de segurança: todo paciente precisa ter ao menos uma ficha (vínculo). Um
-- paciente sem vínculo teria os dados só aqui e os perderia com o DROP.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "pacientes" p
    WHERE NOT EXISTS (SELECT 1 FROM "clinica_paciente" cp WHERE cp."paciente_id" = p."id")
  ) THEN
    RAISE EXCEPTION 'Há pacientes sem vínculo com clínica: a cópia da ficha não pode ser removida.';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "pacientes" DROP COLUMN "bairro",
DROP COLUMN "cep",
DROP COLUMN "endereco",
DROP COLUMN "escolaridade",
DROP COLUMN "identidade",
DROP COLUMN "municipio",
DROP COLUMN "nome",
DROP COLUMN "nome_mae",
DROP COLUMN "numero_carteira",
DROP COLUMN "orgao_expedidor",
DROP COLUMN "profissao",
DROP COLUMN "telefone",
DROP COLUMN "uf",
DROP COLUMN "uf_identidade",
DROP COLUMN "validade_carteira",
DROP COLUMN "whatsapp";

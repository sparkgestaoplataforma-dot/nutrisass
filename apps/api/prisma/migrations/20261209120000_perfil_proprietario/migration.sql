-- SAASN-200: perfil PROPRIETARIO (dono da clínica).
-- Só o valor novo do enum: o Postgres não deixa usar um valor de enum na mesma
-- transação em que ele foi criado. O backfill e o índice único parcial ficam na
-- migration seguinte (`*_backfill_proprietario`).

-- AlterEnum
ALTER TYPE "Perfil" ADD VALUE 'PROPRIETARIO';

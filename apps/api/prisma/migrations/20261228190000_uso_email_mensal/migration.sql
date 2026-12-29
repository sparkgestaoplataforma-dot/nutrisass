-- SAASN-249: contador mensal de e-mails enviados, por tipo. Só números: sem destinatário nem clínica.

-- CreateTable
CREATE TABLE "uso_email_mensal" (
    "competencia" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "enviados" INTEGER NOT NULL DEFAULT 0,
    "falhas" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "uso_email_mensal_pkey" PRIMARY KEY ("competencia","tipo")
);


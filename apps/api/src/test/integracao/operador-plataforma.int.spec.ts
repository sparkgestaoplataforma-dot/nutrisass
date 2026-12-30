import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "@/shared/providers/prisma";
import {
  criarOperador,
  desativarOperador,
  reativarOperador,
  redefinirSenhaOperador,
} from "@/modules/backoffice/infra/operadores.service";
import { criarClinicaGratuita, emailUnico } from "./fixtures";

/** SAASN-238: o que só o banco garante sobre operador, auditoria e autoria da cortesia. */

const SENHA = "senha-de-integracao";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("operador da plataforma no banco", () => {
  it("a cortesia deve aceitar autor nulo ou existente e recusar um id inexistente", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const operador = await criarOperador({ nome: "Operador", email: emailUnico("operador"), senha: SENHA });
    const cortesia = (criadoPorOperadorId: string | null) =>
      prisma.cortesiaClinica.create({ data: { clinicaId, motivo: "integração", criadoPorOperadorId } });

    await expect(cortesia(null)).resolves.toMatchObject({ criadoPorOperadorId: null });
    await expect(cortesia(operador.id)).resolves.toMatchObject({ criadoPorOperadorId: operador.id });
    await expect(cortesia(randomUUID())).rejects.toMatchObject({ code: "P2003" });
  });

  it("não deve deixar apagar o operador que tem auditoria; desativar mantém o registro", async () => {
    const operador = await criarOperador({ nome: "Operador", email: emailUnico("operador"), senha: SENHA });
    await prisma.backofficeAuditLog.create({
      data: { operadorId: operador.id, acao: "TESTE", alvoTipo: "OperadorPlataforma" },
    });

    await expect(prisma.operadorPlataforma.delete({ where: { id: operador.id } })).rejects.toMatchObject({
      code: "P2003",
    });
    await expect(desativarOperador(operador.email)).resolves.toMatchObject({ id: operador.id, ativo: false });
    await expect(prisma.backofficeAuditLog.count({ where: { operadorId: operador.id } })).resolves.toBe(1);
  });

  it("trocar a senha e desativar devem mudar a versão da sessão; reativar não volta à anterior", async () => {
    const { id, email } = await criarOperador({ nome: "Operador", email: emailUnico("versao"), senha: SENHA });
    const versao = async () =>
      (await prisma.operadorPlataforma.findUniqueOrThrow({ where: { id }, select: { versaoSessao: true } })).versaoSessao;

    expect(await versao()).toBe(0);
    await redefinirSenhaOperador(email, `${SENHA}-nova`);
    expect(await versao()).toBe(1);
    await desativarOperador(email);
    expect(await versao()).toBe(2);
    await reativarOperador(email);
    expect(await versao()).toBe(2);
  });

  it("dois cadastros simultâneos do mesmo e-mail devem criar um só operador e responder 409 ao outro", async () => {
    const email = emailUnico("simultaneo");
    const resultados = await Promise.allSettled([
      criarOperador({ nome: "Primeiro", email, senha: SENHA }),
      criarOperador({ nome: "Segundo", email: email.toUpperCase(), senha: SENHA }),
    ]);

    const recusados = resultados.filter((r) => r.status === "rejected");
    expect(recusados).toHaveLength(1);
    expect(recusados[0].reason).toMatchObject({ statusCode: 409 });
    await expect(prisma.operadorPlataforma.count({ where: { email } })).resolves.toBe(1);
  });
});

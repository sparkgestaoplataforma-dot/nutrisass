import { beforeEach, describe, expect, it, vi } from "vitest";
import { COTAS_GRATUITAS, type EditarAdicionalInput, type EditarPlanoInput } from "@nutricao/shared";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { ajustarAoAumentoDeLimite } from "@/modules/assinaturas/infra/adaptacao.service";
import {
  invalidarEntitlementsDeVarias,
  lerEntitlementsNaTransacao,
} from "@/modules/assinaturas/infra/entitlements.service";
import {
  criarAdicional,
  criarPlano,
  editarAdicional,
  editarPlano,
  obterCatalogoBackoffice,
} from "./catalogo-backoffice.service";

/** Catálogo editado pelo operador (SAASN-246, F3.4a). */
vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({
  invalidarEntitlementsDeVarias: vi.fn(),
  lerEntitlementsNaTransacao: vi.fn(),
}));
vi.mock("@/modules/assinaturas/infra/adaptacao.service", () => ({ ajustarAoAumentoDeLimite: vi.fn() }));

const ID = "11111111-1111-4111-8111-111111111111";
const AUTOR = { operadorId: "op-1", ip: "10.0.0.1" };
const LIDO_EM = new Date("2026-12-28T12:00:00.000Z");
const GRAVADO_EM = new Date("2026-12-28T13:00:00.000Z");

const planoNoBanco = {
  id: ID,
  codigo: "PLUS",
  nome: "Plus",
  descricao: "Plano Plus",
  precoCentavos: 3990,
  ordemExibicao: 2,
  destaqueAncora: false,
  cotasJson: { ...COTAS_GRATUITAS },
  recursosJson: { relatorios_completos: true },
  ativo: true,
  atualizadoEm: LIDO_EM,
  _count: { assinaturas: 3 },
};
const adicionalNoBanco = {
  id: ID,
  codigo: "PACOTE_PROFISSIONAIS",
  nome: "Pacote",
  descricao: "+5",
  precoCentavos: 0,
  multiplicavel: true,
  // Ordem das chaves diferente da do schema, como o JSONB devolve.
  efeitoJson: { cota: "max_profissionais_clinicos", tipo: "PACOTE_COTA", incremento: 5 },
  ativo: false,
  atualizadoEm: LIDO_EM,
  _count: { contratacoes: 0 },
};

const edicaoPlano: EditarPlanoInput = {
  atualizadoEm: LIDO_EM.toISOString(),
  nome: "Plus",
  descricao: "Plano Plus",
  precoCentavos: 4990,
  ordemExibicao: 2,
  destaqueAncora: false,
  cotas: { ...COTAS_GRATUITAS, max_secretarias: 7 },
  recursos: { relatorios_completos: true },
  ativo: true,
};
const edicaoAdicional: EditarAdicionalInput = {
  atualizadoEm: LIDO_EM.toISOString(),
  nome: "Pacote",
  descricao: "+5",
  precoCentavos: 1500,
  multiplicavel: true,
  efeito: { tipo: "PACOTE_COTA", cota: "max_profissionais_clinicos", incremento: 5 },
  ativo: true,
};

beforeEach(() => {
  vi.mocked(invalidarEntitlementsDeVarias).mockReset().mockResolvedValue(undefined);
  vi.mocked(ajustarAoAumentoDeLimite).mockReset().mockResolvedValue([]);
  vi.mocked(lerEntitlementsNaTransacao).mockReset().mockResolvedValue({ cotas: COTAS_GRATUITAS } as never);
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock)) as never);
  prismaMock.plano.findUnique.mockResolvedValue(planoNoBanco as never);
  prismaMock.plano.update.mockImplementation((({ data }: any) =>
    Promise.resolve({ ...planoNoBanco, ...data, atualizadoEm: GRAVADO_EM })) as never);
  prismaMock.adicional.findUnique.mockResolvedValue(adicionalNoBanco as never);
  prismaMock.adicional.update.mockResolvedValue({ ...adicionalNoBanco, atualizadoEm: GRAVADO_EM } as never);
  prismaMock.clinica.findMany.mockResolvedValue([{ id: "c1" }, { id: "c2" }] as never);
});

const auditoria = () => prismaMock.backofficeAuditLog.create.mock.calls[0]![0].data;

function nadaGravado() {
  expect(prismaMock.plano.update).not.toHaveBeenCalled();
  expect(prismaMock.adicional.update).not.toHaveBeenCalled();
  expect(prismaMock.backofficeAuditLog.create).not.toHaveBeenCalled();
  expect(invalidarEntitlementsDeVarias).not.toHaveBeenCalled();
}

describe("obterCatalogoBackoffice", () => {
  it("deve devolver também os inativos, com o número de contratações e a versão", async () => {
    prismaMock.plano.findMany.mockResolvedValue([{ ...planoNoBanco, ativo: false }] as never);
    prismaMock.adicional.findMany.mockResolvedValue([adicionalNoBanco] as never);

    const { planos, adicionais } = await obterCatalogoBackoffice();

    expect(planos).toEqual([
      expect.objectContaining({ codigo: "PLUS", ativo: false, contratacoes: 3, atualizadoEm: LIDO_EM.toISOString() }),
    ]);
    expect(planos[0]).not.toHaveProperty("_count");
    expect(adicionais).toEqual([
      expect.objectContaining({ ativo: false, precoCentavos: 0, contratacoes: 0, efeito: edicaoAdicional.efeito }),
    ]);
    // Nenhum filtro por `ativo`.
    expect(prismaMock.plano.findMany.mock.calls[0]![0]).not.toHaveProperty("where");
    expect(prismaMock.adicional.findMany.mock.calls[0]![0]).not.toHaveProperty("where");
  });

  it("deve devolver null no JSON inválido, sem derrubar o catálogo", async () => {
    prismaMock.plano.findMany.mockResolvedValue([{ ...planoNoBanco, cotasJson: { max_secretarias: -1 } }] as never);
    prismaMock.adicional.findMany.mockResolvedValue([{ ...adicionalNoBanco, efeitoJson: {} }] as never);

    const { planos, adicionais } = await obterCatalogoBackoffice();

    expect(planos[0]!.cotas).toBeNull();
    expect(adicionais[0]!.efeito).toBeNull();
  });
});

describe("criarPlano e criarAdicional", () => {
  const { atualizadoEm: _p, ...novoPlano } = edicaoPlano;
  const { atualizadoEm: _a, ...novoAdicional } = edicaoAdicional;

  it("deve criar o plano e auditar com o valor gravado", async () => {
    prismaMock.plano.create.mockResolvedValue({ ...planoNoBanco, codigo: "PREMIUM", _count: { assinaturas: 0 } } as never);

    await criarPlano({ codigo: "PREMIUM", ...novoPlano }, AUTOR);

    expect(auditoria()).toMatchObject({
      ...AUTOR,
      acao: "CRIAR_PLANO",
      alvoTipo: "Plano",
      alvoId: ID,
      detalhesJson: { antes: null, depois: { codigo: "PREMIUM", precoCentavos: 4990 } },
    });
  });

  it("deve criar o adicional e auditar", async () => {
    prismaMock.adicional.create.mockResolvedValue(adicionalNoBanco as never);

    await criarAdicional({ codigo: "PACOTE_NOVO", ...novoAdicional }, AUTOR);

    expect(auditoria()).toMatchObject({ acao: "CRIAR_ADICIONAL", alvoTipo: "Adicional", alvoId: ID });
  });

  it("deve recusar código repetido (409)", async () => {
    const repetido = Object.assign(new Error("único"), { code: "P2002" });
    prismaMock.plano.create.mockRejectedValue(repetido);
    prismaMock.adicional.create.mockRejectedValue(repetido);

    await expect(criarPlano({ codigo: "PLUS", ...novoPlano }, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    await expect(criarAdicional({ codigo: "PACOTE", ...novoAdicional }, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("editarPlano", () => {
  it("deve gravar, auditar antes e depois e invalidar só as clínicas do plano, depois do commit", async () => {
    const plano = await editarPlano(ID, edicaoPlano, AUTOR);

    expect(plano.atualizadoEm).toBe(GRAVADO_EM.toISOString());
    expect(auditoria()).toMatchObject({
      ...AUTOR,
      acao: "EDITAR_PLANO",
      alvoId: ID,
      detalhesJson: {
        codigo: "PLUS",
        antes: { precoCentavos: 3990, cotasJson: { max_secretarias: 1 } },
        depois: { precoCentavos: 4990, cotasJson: { max_secretarias: 7 } },
      },
    });
    expect(prismaMock.clinica.findMany).toHaveBeenCalledWith({
      where: { assinatura: { planoId: ID } },
      select: { id: true },
    });
    expect(invalidarEntitlementsDeVarias).toHaveBeenCalledWith(["c1", "c2"]);
  });

  it("deve preservar o preço contratado: nenhuma assinatura é escrita", async () => {
    await editarPlano(ID, edicaoPlano, AUTOR);

    expect(prismaMock.assinaturaClinica.update).not.toHaveBeenCalled();
    expect(prismaMock.assinaturaClinica.updateMany).not.toHaveBeenCalled();
  });

  it("deve invalidar todas as clínicas ao editar o GRATUITO", async () => {
    const gratuito = { ...planoNoBanco, codigo: "GRATUITO", precoCentavos: 0 };
    prismaMock.plano.findUnique.mockResolvedValue(gratuito as never);
    prismaMock.plano.update.mockResolvedValue(gratuito as never);

    await editarPlano(ID, { ...edicaoPlano, precoCentavos: 0 }, AUTOR);

    expect(prismaMock.clinica.findMany).toHaveBeenCalledWith({ where: {}, select: { id: true } });
  });

  it.each([
    ["desativar", { ativo: false, precoCentavos: 0 }],
    ["dar preço", { precoCentavos: 1 }],
  ])("deve recusar %s ao GRATUITO (409)", async (_caso, mudanca) => {
    prismaMock.plano.findUnique.mockResolvedValue({ ...planoNoBanco, codigo: "GRATUITO" } as never);

    await expect(editarPlano(ID, { ...edicaoPlano, ...mudanca }, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });

  it("deve recusar plano pago ativo sem preço, na edição e na criação (422)", async () => {
    const { atualizadoEm: _versao, ...campos } = { ...edicaoPlano, precoCentavos: 0 };

    await expect(editarPlano(ID, { ...edicaoPlano, precoCentavos: 0 }, AUTOR)).rejects.toMatchObject({ statusCode: 422 });
    await expect(criarPlano({ codigo: "NOVO", ...campos }, AUTOR)).rejects.toMatchObject({ statusCode: 422 });
    nadaGravado();
    expect(prismaMock.plano.create).not.toHaveBeenCalled();
  });

  it("deve aceitar plano pago sem preço enquanto estiver inativo", async () => {
    await editarPlano(ID, { ...edicaoPlano, precoCentavos: 0, ativo: false }, AUTOR);

    expect(prismaMock.plano.update).toHaveBeenCalled();
  });

  it("deve responder 409 quando o atualizadoEm estiver velho", async () => {
    prismaMock.plano.findUnique.mockResolvedValue({ ...planoNoBanco, atualizadoEm: GRAVADO_EM } as never);

    await expect(editarPlano(ID, edicaoPlano, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });

  it("deve responder 404 para plano inexistente", async () => {
    prismaMock.plano.findUnique.mockResolvedValue(null);

    await expect(editarPlano(ID, edicaoPlano, AUTOR)).rejects.toMatchObject({ statusCode: 404 });
    nadaGravado();
  });

  it("deve responder com o plano gravado, e logar, se não conseguir ler as clínicas depois do commit", async () => {
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    prismaMock.clinica.findMany.mockRejectedValue(new Error("banco fora"));

    await expect(editarPlano(ID, edicaoPlano, AUTOR)).resolves.toMatchObject({ atualizadoEm: GRAVADO_EM.toISOString() });
    // Uma vez pelo cache, outra pela reativação: cada etapa falha sozinha.
    expect(erros).toHaveBeenCalledTimes(2);
    erros.mockRestore();
  });

  it("não deve invalidar o cache se a transação falhar", async () => {
    prismaMock.backofficeAuditLog.create.mockRejectedValue(new Error("auditoria fora"));

    await expect(editarPlano(ID, edicaoPlano, AUTOR)).rejects.toThrow("auditoria fora");
    expect(invalidarEntitlementsDeVarias).not.toHaveBeenCalled();
  });
});

describe("editarPlano: aumento do limite de assentos (SAASN-256)", () => {
  const COM_ALGUEM_A_AJUSTAR = {
    OR: [
      { vinculosUsuarios: { some: { status: "INATIVO", motivoInativacao: "DOWNGRADE_PLANO" } } },
      { periodosAdaptacao: { some: { encerradoEm: null } } },
    ],
  };
  const ajustadas = () => vi.mocked(ajustarAoAumentoDeLimite).mock.calls.map(([, clinicaId]) => clinicaId);
  const reativacoes = () =>
    prismaMock.backofficeAuditLog.create.mock.calls.map(([a]) => a.data).filter((d) => d.acao === "REATIVAR_EQUIPE_POR_PLANO");

  it("deve ajustar só as clínicas do plano com alguém a voltar, comparando com o plano anterior, e auditar os ids", async () => {
    vi.mocked(ajustarAoAumentoDeLimite).mockResolvedValueOnce([{ id: "v1", usuarioId: "u1" }]).mockResolvedValueOnce([]);

    await editarPlano(ID, edicaoPlano, AUTOR);

    expect(prismaMock.clinica.findMany).toHaveBeenLastCalledWith({
      where: { assinatura: { planoId: ID }, ...COM_ALGUEM_A_AJUSTAR },
      select: { id: true },
    });
    expect(lerEntitlementsNaTransacao).toHaveBeenCalledWith(prismaMock, "c1", planoNoBanco);
    expect(ajustadas()).toEqual(["c1", "c2"]);
    expect(reativacoes()).toEqual([
      {
        ...AUTOR,
        acao: "REATIVAR_EQUIPE_POR_PLANO",
        alvoTipo: "Clinica",
        alvoId: "c1",
        detalhesJson: { planoId: ID, codigo: "PLUS", vinculosReativados: ["v1"] },
      },
    ]);
  });

  it("não deve procurar clínicas quando nenhum limite de assento muda", async () => {
    await editarPlano(ID, { ...edicaoPlano, cotas: { ...COTAS_GRATUITAS, max_questionarios: 99 } }, AUTOR);

    expect(prismaMock.clinica.findMany).toHaveBeenCalledOnce();
    expect(ajustarAoAumentoDeLimite).not.toHaveBeenCalled();
  });

  it("deve seguir para as outras clínicas e responder com o plano quando uma falha, logando o id dela", async () => {
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(ajustarAoAumentoDeLimite).mockRejectedValueOnce(new Error("trava expirou")).mockResolvedValueOnce([]);

    await expect(editarPlano(ID, edicaoPlano, AUTOR)).resolves.toMatchObject({ codigo: "PLUS" });

    expect(ajustadas()).toEqual(["c1", "c2"]);
    expect(erros).toHaveBeenCalledOnce();
    expect(String(erros.mock.calls[0]![0])).toContain("c1");
    erros.mockRestore();
  });
});

describe("editarAdicional", () => {
  const contratado = { ...adicionalNoBanco, _count: { contratacoes: 2 } };

  it("deve mudar preço e situação do adicional contratado, com o efeito igual", async () => {
    prismaMock.adicional.findUnique.mockResolvedValue(contratado as never);

    await editarAdicional(ID, edicaoAdicional, AUTOR);

    expect(auditoria()).toMatchObject({
      acao: "EDITAR_ADICIONAL",
      detalhesJson: { antes: { precoCentavos: 0, ativo: false }, depois: { precoCentavos: 1500, ativo: true } },
    });
    expect(prismaMock.assinaturaAdicional.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["efeito", { efeito: { tipo: "PACOTE_COTA", cota: "max_profissionais_clinicos", incremento: 6 } as const }],
    ["multiplicavel", { multiplicavel: false }],
  ])("deve recusar mudar %s do adicional contratado (409)", async (_campo, mudanca) => {
    prismaMock.adicional.findUnique.mockResolvedValue(contratado as never);

    await expect(editarAdicional(ID, { ...edicaoAdicional, ...mudanca }, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });

  it("deve permitir mudar o efeito de quem ninguém contratou", async () => {
    await editarAdicional(ID, { ...edicaoAdicional, multiplicavel: false }, AUTOR);

    expect(prismaMock.adicional.update).toHaveBeenCalledOnce();
  });

  it("deve responder 409 com atualizadoEm velho e 404 para adicional inexistente", async () => {
    prismaMock.adicional.findUnique.mockResolvedValueOnce({ ...adicionalNoBanco, atualizadoEm: GRAVADO_EM } as never);
    await expect(editarAdicional(ID, edicaoAdicional, AUTOR)).rejects.toMatchObject({ statusCode: 409 });

    prismaMock.adicional.findUnique.mockResolvedValueOnce(null);
    await expect(editarAdicional(ID, edicaoAdicional, AUTOR)).rejects.toMatchObject({ statusCode: 404 });
    nadaGravado();
  });
});

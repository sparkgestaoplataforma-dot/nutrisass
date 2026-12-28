import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeusLimites } from "@nutricao/shared";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { obterMeusLimites } from "@/modules/assinaturas/infra/assinaturas.service";
import { detalharClinica, listarClinicas } from "./clinicas-backoffice.service";

vi.mock("@/modules/assinaturas/infra/assinaturas.service", () => ({ obterMeusLimites: vi.fn() }));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const CRIADO_EM = new Date("2026-12-01T12:00:00.000Z");

const LIMITES: MeusLimites = {
  status: "ATIVA",
  plano: { codigo: "PLUS", nome: "Plus" },
  toleranciaAte: null,
  quotas: {
    max_profissionais_clinicos: { limite: 3, uso: 2 },
    max_secretarias: { limite: 2, uso: 1 },
    max_templates_plano: { limite: null, uso: 7 },
    max_questionarios: { limite: 10, uso: 4 },
    max_alimentos_custom: { limite: 100, uso: 9 },
  },
  features: { relatorios_completos: true },
};

function clinicaDoBanco(extra: Record<string, unknown> = {}) {
  return {
    id: CLINICA,
    nome: "Clínica Vida",
    cnpj: "12.345.678/0001-90",
    tipo: "CLINICA",
    ativa: true,
    criadoEm: CRIADO_EM,
    assinatura: { status: "ATIVA", plano: { codigo: "PLUS", nome: "Plus" } },
    vinculosUsuarios: [{ usuario: { id: "u-1", nome: "Ana Dona", email: "ana@vida.test" } }],
    ...extra,
  };
}

/** `where` da listagem, conferindo que a contagem usa exatamente o mesmo filtro. */
function whereDaLista() {
  const where = prismaMock.clinica.findMany.mock.calls[0]![0]!.where;
  expect(prismaMock.clinica.count.mock.calls[0]![0]!.where).toEqual(where);
  return where;
}

beforeEach(() => {
  vi.mocked(obterMeusLimites).mockReset().mockResolvedValue(LIMITES);
  prismaMock.plano.findUnique.mockResolvedValue({ codigo: "GRATUITO", nome: "Gratuito" } as never);
});

describe("clinicas-backoffice.service — listarClinicas (SAASN-245)", () => {
  beforeEach(() => {
    prismaMock.clinica.findMany.mockResolvedValue([clinicaDoBanco()] as never);
    prismaMock.clinica.count.mockResolvedValue(45);
  });

  it("deve paginar no banco, da mais nova para a mais antiga, e devolver o item fechado", async () => {
    const pagina = await listarClinicas({ page: 3, limit: 20 });

    expect(prismaMock.clinica.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 40, take: 20, orderBy: [{ criadoEm: "desc" }, { id: "asc" }] }),
    );
    expect(whereDaLista()).toEqual({ AND: [] });
    expect(pagina).toEqual({
      data: [
        {
          id: CLINICA,
          nome: "Clínica Vida",
          cnpj: "12.345.678/0001-90",
          tipo: "CLINICA",
          ativa: true,
          criadoEm: "2026-12-01T12:00:00.000Z",
          plano: { codigo: "PLUS", nome: "Plus" },
          status: "ATIVA",
          proprietario: { usuarioId: "u-1", nome: "Ana Dona", email: "ana@vida.test" },
        },
      ],
      total: 45,
      page: 3,
      limit: 20,
      totalPages: 3,
    });
  });

  it("deve filtrar por plano, status e situação", async () => {
    await listarClinicas({ planoCodigo: "PLUS", status: "EM_TOLERANCIA", ativa: false, page: 1, limit: 20 });

    expect(whereDaLista()).toEqual({
      AND: [{ ativa: false }, { assinatura: { plano: { codigo: "PLUS" } } }, { assinatura: { status: "EM_TOLERANCIA" } }],
    });
  });

  it("deve incluir a clínica sem assinatura nos filtros do Gratuito", async () => {
    await listarClinicas({ planoCodigo: "GRATUITO", status: "GRATUITO", page: 1, limit: 20 });

    expect(whereDaLista()).toEqual({
      AND: [
        { OR: [{ assinatura: { plano: { codigo: "GRATUITO" } } }, { assinatura: null }] },
        { OR: [{ assinatura: { status: "GRATUITO" } }, { assinatura: null }] },
      ],
    });
  });

  it("deve mostrar a clínica sem assinatura como Gratuito, com o nome do catálogo", async () => {
    prismaMock.clinica.findMany.mockResolvedValue([clinicaDoBanco({ assinatura: null })] as never);

    const { data } = await listarClinicas({ page: 1, limit: 20 });

    expect(data[0]).toMatchObject({ plano: { codigo: "GRATUITO", nome: "Gratuito" }, status: "GRATUITO" });
  });

  it("deve buscar por nome da clínica e e-mail do proprietário, nunca por paciente", async () => {
    await listarClinicas({ busca: "Clínica 24 Horas", page: 1, limit: 20 });

    const contem = { contains: "Clínica 24 Horas", mode: "insensitive" };
    const where = whereDaLista();
    // Os dígitos de um nome não viram busca por CNPJ.
    expect(where).toEqual({
      AND: [
        {
          OR: [
            { nome: contem },
            { vinculosUsuarios: { some: { perfil: "PROPRIETARIO", usuario: { email: contem } } } },
          ],
        },
      ],
    });
    expect(JSON.stringify(where)).not.toMatch(/paciente/i);
  });

  it.each([
    ["12.345.678/0001-90", "12345678000190%"],
    ["12345678000190", "12345678000190%"],
    [" 12345678/0001-90 ", "12345678000190%"],
    ["12.345.678", "12345678%"],
    ["12.abc.345/01de-35", "12ABC34501DE35%"],
  ])("deve buscar o CNPJ %j sem pontuação, pelo começo", async (busca, prefixo) => {
    prismaMock.$queryRaw.mockResolvedValue([{ id: CLINICA }] as never);

    await listarClinicas({ busca, page: 1, limit: 20 });

    expect(prismaMock.$queryRaw.mock.calls[0]!.slice(1)).toEqual([prefixo]);
    const [{ OR }] = (whereDaLista() as { AND: [{ OR: unknown[] }] }).AND;
    expect(OR).toContainEqual({ id: { in: [CLINICA] } });
  });

  it.each(["Clínica 24 Horas", "ana123@vida.test", "24", "123456780001901"])(
    "não deve procurar CNPJ para %j",
    async (busca) => {
      await listarClinicas({ busca, page: 1, limit: 20 });
      expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    },
  );

  it("deve ler só os campos cadastrais: nada de CPF, senha ou dado de paciente", async () => {
    await listarClinicas({ page: 1, limit: 20 });

    const { select } = prismaMock.clinica.findMany.mock.calls[0]![0]!;
    expect(select).toBeDefined();
    expect(JSON.stringify(select)).not.toMatch(/cpf|senha|paciente|evolu|medida|avaliac|aceite/i);
  });
});

describe("clinicas-backoffice.service — detalharClinica (SAASN-245)", () => {
  beforeEach(() => {
    prismaMock.clinica.findUnique.mockResolvedValue(
      clinicaDoBanco({ telefone: "11999990000", email: "contato@vida.test", endereco: "Rua A, 1" }) as never,
    );
    prismaMock.clinicaUsuario.findMany.mockResolvedValue([
      {
        perfil: "PROPRIETARIO",
        status: "ATIVO",
        motivoInativacao: null,
        inativadoEm: null,
        usuario: { id: "u-1", nome: "Ana Dona", email: "ana@vida.test" },
      },
      {
        perfil: "SECRETARIA",
        status: "INATIVO",
        motivoInativacao: "MANUAL",
        inativadoEm: CRIADO_EM,
        usuario: { id: "u-2", nome: "Bia", email: "bia@vida.test" },
      },
    ] as never);
    prismaMock.clinicaPaciente.count.mockResolvedValueOnce(12).mockResolvedValueOnce(3);
    prismaMock.agendamento.count.mockResolvedValue(80);
    prismaMock.planoAlimentar.count.mockResolvedValue(25);
  });

  it("deve devolver o cadastro, a equipe, os contadores e os limites do proprietário", async () => {
    const detalhe = await detalharClinica(CLINICA);

    expect(detalhe).toEqual({
      id: CLINICA,
      nome: "Clínica Vida",
      cnpj: "12.345.678/0001-90",
      tipo: "CLINICA",
      ativa: true,
      criadoEm: "2026-12-01T12:00:00.000Z",
      plano: { codigo: "PLUS", nome: "Plus" },
      status: "ATIVA",
      proprietario: { usuarioId: "u-1", nome: "Ana Dona", email: "ana@vida.test" },
      telefone: "11999990000",
      email: "contato@vida.test",
      endereco: "Rua A, 1",
      equipe: [
        {
          usuarioId: "u-1",
          nome: "Ana Dona",
          email: "ana@vida.test",
          perfil: "PROPRIETARIO",
          status: "ATIVO",
          motivoInativacao: null,
          inativadoEm: null,
        },
        {
          usuarioId: "u-2",
          nome: "Bia",
          email: "bia@vida.test",
          perfil: "SECRETARIA",
          status: "INATIVO",
          motivoInativacao: "MANUAL",
          inativadoEm: "2026-12-01T12:00:00.000Z",
        },
      ],
      contadores: {
        pacientesAtivos: 12,
        pacientesInativos: 3,
        agendamentos: 80,
        planosAlimentares: 25,
        modelosPlanoAlimentar: 7,
        questionariosAtivos: 4,
      },
      limites: LIMITES,
    });
    expect(obterMeusLimites).toHaveBeenCalledWith(CLINICA, { perfil: "PROPRIETARIO" });
  });

  it("deve contar só registros da clínica pedida", async () => {
    await detalharClinica(CLINICA);

    expect(prismaMock.clinicaPaciente.count.mock.calls.map(([args]) => args)).toEqual([
      { where: { clinicaId: CLINICA, status: "ATIVO" } },
      { where: { clinicaId: CLINICA, status: "INATIVO" } },
    ]);
    expect(prismaMock.agendamento.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA } });
    expect(prismaMock.planoAlimentar.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, isTemplate: false } });
  });

  it("deve ler a equipe só desta clínica, sem CPF e sem os outros vínculos da pessoa", async () => {
    await detalharClinica(CLINICA);

    const args = prismaMock.clinicaUsuario.findMany.mock.calls[0]![0]!;
    expect(args.where).toEqual({ clinicaId: CLINICA });
    expect(args.select!.usuario).toEqual({ select: { id: true, nome: true, email: true } });
  });

  it("deve responder 404 para clínica inexistente, sem contar nem calcular limites", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue(null);

    await expect(detalharClinica(CLINICA)).rejects.toMatchObject({ statusCode: 404 });

    expect(obterMeusLimites).not.toHaveBeenCalled();
    expect(prismaMock.clinicaPaciente.count).not.toHaveBeenCalled();
    expect(prismaMock.clinicaUsuario.findMany).not.toHaveBeenCalled();
  });

  it("deve tratar a clínica sem assinatura como Gratuito", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue(clinicaDoBanco({ assinatura: null }) as never);

    await expect(detalharClinica(CLINICA)).resolves.toMatchObject({
      plano: { codigo: "GRATUITO", nome: "Gratuito" },
      status: "GRATUITO",
    });
  });
});

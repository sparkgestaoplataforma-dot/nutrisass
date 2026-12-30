import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "express-async-errors";
import express from "express";
import { randomInt, randomUUID } from "node:crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";
import {
  updateClinicaSchema,
  type ClinicaBackoffice,
  type ClinicaDetalheBackoffice,
  type PaginatedResponse,
} from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { criarOperador } from "@/modules/backoffice/infra/operadores.service";
import { atualizarDadosClinica } from "@/modules/clinica/infra/clinica.service";
import { criarClinicaGratuita, emailUnico, gerarCpf } from "./fixtures";

/**
 * SAASN-245: as clínicas que o operador lê, pelo corpo HTTP inteiro e contra o banco real.
 * O banco é compartilhado com os outros arquivos da suíte: cada teste isola as suas
 * clínicas pela busca.
 */

let server: Server;
let baseUrl: string;
let token: string;

beforeAll(async () => {
  const app = express();
  app.use("/api/backoffice", backofficeRoutes);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/backoffice/clinicas`;

  const { id } = await criarOperador({ nome: "Operador", email: emailUnico("clinicas"), senha: "senha-de-integracao" });
  token = emitirTokenOperador({ id, versaoSessao: 0 });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
});

async function get(caminho: string) {
  const resposta = await fetch(`${baseUrl}${caminho}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: resposta.status, texto: await resposta.text() };
}

async function listar(query: Record<string, string>): Promise<PaginatedResponse<ClinicaBackoffice>> {
  const { status, texto } = await get(`?${new URLSearchParams(query)}`);
  expect(status, texto).toBe(200);
  return JSON.parse(texto).data;
}

async function idsDaBusca(query: Record<string, string>): Promise<string[]> {
  return (await listar(query)).data.map((clinica) => clinica.id);
}

async function detalhar(clinicaId: string): Promise<ClinicaDetalheBackoffice> {
  const { status, texto } = await get(`/${clinicaId}`);
  expect(status, texto).toBe(200);
  return JSON.parse(texto).data;
}

async function renomear(clinicaId: string, data: { nome?: string; criadoEm?: Date }) {
  await prisma.clinica.update({ where: { id: clinicaId }, data });
}

/** Paciente ATIVO ou INATIVO na clínica, com todo dado pessoal rastreável por `marca`. */
async function criarPaciente(clinicaId: string, marca: string, status: "ATIVO" | "INATIVO" = "ATIVO") {
  return prisma.paciente.create({
    data: {
      cpf: gerarCpf(),
      email: `global-${marca}@integracao.test`,
      vinculos: {
        create: {
          clinicaId,
          status,
          inativadoEm: status === "INATIVO" ? new Date() : null,
          nome: `Paciente ${marca}`,
          email: `ficha-${marca}@integracao.test`,
          telefone: marca,
        },
      },
    },
    select: { id: true, cpf: true },
  });
}

describe("clínicas no painel do operador — LGPD", () => {
  it("não deve trazer paciente, evolução, plano, agendamento nem CPF na lista e no detalhe", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    const marca = `sigilo${randomUUID().replaceAll("-", "")}`;
    await renomear(clinicaId, { nome: `Clínica LGPD ${clinicaId}` });
    const paciente = await criarPaciente(clinicaId, marca);
    const registro = { clinicaId, pacienteId: paciente.id };
    await prisma.evolucaoClinica.create({ data: { ...registro, usuarioId: proprietarioId, estadoClinico: `Evolução ${marca}` } });
    await prisma.planoAlimentar.create({ data: { ...registro, usuarioId: proprietarioId, titulo: `Plano ${marca}` } });
    await prisma.agendamento.create({
      data: {
        ...registro,
        criadoPorUsuarioId: proprietarioId,
        nutricionistaId: proprietarioId,
        dataHora: new Date(),
        tipo: "CONSULTA",
        observacao: `Agenda ${marca}`,
      },
    });
    const { cpf } = await prisma.usuario.findUniqueOrThrow({ where: { id: proprietarioId }, select: { cpf: true } });

    const lista = await get(`?busca=${clinicaId}`);
    const detalhe = await get(`/${clinicaId}`);

    // As duas respostas trazem mesmo a clínica: senão, a ausência não provaria nada.
    expect(JSON.parse(lista.texto).data.total).toBe(1);
    expect(JSON.parse(detalhe.texto).data.contadores).toMatchObject({ pacientesAtivos: 1, agendamentos: 1, planosAlimentares: 1 });
    for (const { status, texto } of [lista, detalhe]) {
      expect(status).toBe(200);
      for (const sigiloso of [marca, paciente.id, paciente.cpf!, cpf!, "hash-irrelevante"]) {
        expect(texto).not.toContain(sigiloso);
      }
    }
    // Nem a busca acha a clínica pelo paciente.
    expect(await idsDaBusca({ busca: marca })).toEqual([]);
  });

  it("não deve revelar as outras clínicas de quem está na equipe", async () => {
    const [aqui, outra] = [await criarClinicaGratuita(), await criarClinicaGratuita()];
    const nomeOutra = `Outra ${randomUUID()}`;
    await renomear(outra.clinicaId, { nome: nomeOutra });
    await prisma.clinicaUsuario.create({
      data: { clinicaId: aqui.clinicaId, usuarioId: outra.proprietarioId, perfil: "ADMIN", status: "ATIVO" },
    });

    const { texto } = await get(`/${aqui.clinicaId}`);

    const { equipe } = JSON.parse(texto).data as ClinicaDetalheBackoffice;
    expect(equipe.find((m) => m.usuarioId === outra.proprietarioId)).toMatchObject({ perfil: "ADMIN", status: "ATIVO" });
    expect(texto).not.toContain(outra.clinicaId);
    expect(texto).not.toContain(nomeOutra);
  });
});

describe("clínicas no painel do operador — detalhe", () => {
  it("deve contar só os registros da clínica pedida", async () => {
    const [aqui, outra] = [await criarClinicaGratuita(), await criarClinicaGratuita()];
    const compartilhado = await criarPaciente(aqui.clinicaId, randomUUID());
    await criarPaciente(aqui.clinicaId, randomUUID(), "INATIVO");
    await prisma.clinicaPaciente.create({
      data: { clinicaId: outra.clinicaId, pacienteId: compartilhado.id, nome: "Ficha na outra", status: "ATIVO" },
    });
    const plano = (clinicaId: string, usuarioId: string, isTemplate: boolean) => ({
      clinicaId,
      usuarioId,
      isTemplate,
      titulo: "Plano",
      pacienteId: isTemplate ? null : compartilhado.id,
    });
    await prisma.planoAlimentar.createMany({
      data: [
        plano(aqui.clinicaId, aqui.proprietarioId, false),
        plano(aqui.clinicaId, aqui.proprietarioId, true),
        plano(aqui.clinicaId, aqui.proprietarioId, true),
        plano(outra.clinicaId, outra.proprietarioId, false),
      ],
    });
    await prisma.questionario.createMany({
      data: [
        { clinicaId: aqui.clinicaId, nome: "Ativo" },
        { clinicaId: aqui.clinicaId, nome: "Inativo", ativo: false },
        { clinicaId: outra.clinicaId, nome: "Ativo" },
      ],
    });

    const { contadores, limites } = await detalhar(aqui.clinicaId);

    expect(contadores).toEqual({
      pacientesAtivos: 1,
      pacientesInativos: 1,
      agendamentos: 0,
      planosAlimentares: 1,
      modelosPlanoAlimentar: 2,
      questionariosAtivos: 1,
    });
    expect(limites.quotas.max_profissionais_clinicos.uso).toBe(1);
    expect((await detalhar(outra.clinicaId)).contadores).toMatchObject({ pacientesAtivos: 1, planosAlimentares: 1 });
  });

  it("deve responder 404 para clínica inexistente", async () => {
    expect((await get(`/${randomUUID()}`)).status).toBe(404);
  });
});

describe("clínicas no painel do operador — lista", () => {
  /** Grava pelo mesmo caminho de Configurações > Clínica: campo sem máscara e Zod de texto livre. */
  async function clinicaComCnpj(cnpj: string): Promise<string> {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    await atualizarDadosClinica(clinicaId, proprietarioId, updateClinicaSchema.parse({ cnpj }));
    return clinicaId;
  }

  const digitos = () => String(randomInt(10 ** 13, 10 ** 14 - 1));
  const mascara = (c: string) => c.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");

  it.each([
    ["só dígitos", (c: string) => c],
    ["máscara completa", mascara],
    ["máscara parcial", (c: string) => `${c.slice(0, 8)}/${c.slice(8, 12)}-${c.slice(12)}`],
    ["espaços", (c: string) => ` ${c.slice(0, 8)} ${c.slice(8)} `],
  ])("deve achar o CNPJ gravado com %s, digitado com ou sem máscara", async (_formato, gravar) => {
    const cnpj = digitos();
    const clinicaId = await clinicaComCnpj(gravar(cnpj));

    expect(await idsDaBusca({ busca: cnpj })).toEqual([clinicaId]);
    expect(await idsDaBusca({ busca: mascara(cnpj) })).toEqual([clinicaId]);
    // Só a raiz (8 primeiros), como quem procura todas as filiais.
    expect(await idsDaBusca({ busca: mascara(cnpj).slice(0, 10) })).toContain(clinicaId);
  });

  it("deve achar o CNPJ alfanumérico, em maiúsculas ou minúsculas", async () => {
    const cnpj = `${randomUUID().replaceAll("-", "").slice(0, 11).toUpperCase()}Z35`;
    const clinicaId = await clinicaComCnpj(mascara(cnpj));

    for (const busca of [cnpj, mascara(cnpj), mascara(cnpj).toLowerCase()]) {
      expect(await idsDaBusca({ busca })).toEqual([clinicaId]);
    }
  });

  it("deve achar pelo e-mail do proprietário, e não pelo de outra pessoa da equipe", async () => {
    const [aqui, outra] = [await criarClinicaGratuita(), await criarClinicaGratuita()];
    await prisma.clinicaUsuario.create({
      data: { clinicaId: aqui.clinicaId, usuarioId: outra.proprietarioId, perfil: "ADMIN", status: "ATIVO" },
    });
    const { email } = await prisma.usuario.findUniqueOrThrow({ where: { id: outra.proprietarioId } });

    expect(await idsDaBusca({ busca: email.toUpperCase() })).toEqual([outra.clinicaId]);
  });

  it("deve tratar a clínica sem assinatura como Gratuito, inclusive nos filtros", async () => {
    const [comAssinatura, semAssinatura] = [await criarClinicaGratuita(), await criarClinicaGratuita()];
    const grupo = `Grupo ${randomUUID()}`;
    await renomear(comAssinatura.clinicaId, { nome: `${grupo} A` });
    await renomear(semAssinatura.clinicaId, { nome: `${grupo} B` });
    await prisma.assinaturaClinica.delete({ where: { clinicaId: semAssinatura.clinicaId } });
    const plus = await prisma.plano.findUniqueOrThrow({ where: { codigo: "PLUS" }, select: { id: true } });
    const paga = await criarClinicaGratuita();
    await renomear(paga.clinicaId, { nome: `${grupo} C` });
    await prisma.assinaturaClinica.update({
      where: { clinicaId: paga.clinicaId },
      data: { planoId: plus.id, status: "ATIVA", diaVencimento: 10 },
    });

    const gratuitas = [comAssinatura.clinicaId, semAssinatura.clinicaId].sort();
    expect((await idsDaBusca({ busca: grupo, planoCodigo: "GRATUITO" })).sort()).toEqual(gratuitas);
    expect((await idsDaBusca({ busca: grupo, status: "GRATUITO" })).sort()).toEqual(gratuitas);
    expect(await idsDaBusca({ busca: grupo, planoCodigo: "PLUS", status: "ATIVA" })).toEqual([paga.clinicaId]);

    expect(await detalhar(semAssinatura.clinicaId)).toMatchObject({
      plano: { codigo: "GRATUITO", nome: "Gratuito" },
      status: "GRATUITO",
      limites: { plano: { codigo: "GRATUITO" } },
    });
  });

  it("deve paginar sem repetir nem pular, com desempate por id, e filtrar a suspensa", async () => {
    const grupo = `Página ${randomUUID()}`;
    const mesmaData = new Date("2026-12-01T12:00:00.000Z");
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { clinicaId } = await criarClinicaGratuita();
      await renomear(clinicaId, { nome: `${grupo} ${i}`, criadoEm: mesmaData });
      ids.push(clinicaId);
    }
    const maisNova = await criarClinicaGratuita();
    await renomear(maisNova.clinicaId, { nome: `${grupo} nova` });
    await prisma.clinica.update({ where: { id: maisNova.clinicaId }, data: { ativa: false } });

    const paginas = [];
    for (const page of ["1", "2", "3"]) paginas.push(await listar({ busca: grupo, limit: "2", page }));

    expect(paginas.flatMap((p) => p.data.map((c) => c.id))).toEqual([maisNova.clinicaId, ...ids.sort()]);
    expect(paginas[0]).toMatchObject({ total: 4, totalPages: 2, limit: 2, page: 1 });
    expect(await idsDaBusca({ busca: grupo, ativa: "false" })).toEqual([maisNova.clinicaId]);
  });
});

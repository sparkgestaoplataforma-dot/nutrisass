import { describe, it, expect } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import * as conveniosService from "@/modules/convenios/infra/convenios.service";
import * as examesService from "@/modules/exames/infra/exames.service";
import * as alimentosService from "@/modules/alimentos/infra/alimentos.service";

/**
 * SAASN-184: excluir convênio, exame base ou alimento da clínica apenas o oculta
 * (`ativo = false`) quando está em uso; sem uso, é apagado de verdade. Agendamentos, fichas, solicitações de exame e planos alimentares
 * que já o referenciam continuam íntegros; nada é apagado do banco.
 */
const CLINICA = "11111111-1111-4111-8111-111111111111";
const ID = "55555555-5555-4555-8555-555555555555";
const EM_USO = Object.assign(new Error("Foreign key constraint violated"), { code: "P2003" });

describe("exclusão preserva o histórico (SAASN-184)", () => {
  describe("cadastro sem uso é apagado de verdade", () => {
    it("convênio sem uso: delete e nada de ocultar", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA } as never);
      await conveniosService.excluirConvenio(ID, CLINICA);
      expect(prismaMock.convenio.delete).toHaveBeenCalledWith({ where: { id: ID } });
      expect(prismaMock.convenio.update).not.toHaveBeenCalled();
    });

    it("exame sem uso: delete e nada de ocultar", async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA, isBase: false } as never);
      await examesService.excluirExameBase(ID, CLINICA);
      expect(prismaMock.exameBase.delete).toHaveBeenCalledWith({ where: { id: ID } });
      expect(prismaMock.exameBase.update).not.toHaveBeenCalled();
    });

    it("alimento sem uso: delete e nada de ocultar", async () => {
      prismaMock.alimento.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA } as never);
      await alimentosService.excluir(ID, CLINICA);
      expect(prismaMock.alimento.delete).toHaveBeenCalledWith({ where: { id: ID } });
      expect(prismaMock.alimento.update).not.toHaveBeenCalled();
    });

    it("erro que não é de FK em uso é repassado, sem ocultar", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA } as never);
      prismaMock.convenio.delete.mockRejectedValue(new Error("conexão caiu"));
      await expect(conveniosService.excluirConvenio(ID, CLINICA)).rejects.toThrow("conexão caiu");
      expect(prismaMock.convenio.update).not.toHaveBeenCalled();
    });
  });

  describe("convênio", () => {
    it("excluir o convênio em uso (FK recusa com P2003) só oculta (ativo=false)", async () => {
      prismaMock.convenio.delete.mockRejectedValue(EM_USO);
      prismaMock.convenio.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA } as never);

      await conveniosService.excluirConvenio(ID, CLINICA);

      expect(prismaMock.convenio.findFirst).toHaveBeenCalledWith({
        where: { id: ID, clinicaId: CLINICA, ativo: true },
      });
      expect(prismaMock.convenio.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { ativo: false },
      });
      expect(prismaMock.convenio.delete).toHaveBeenCalledWith({ where: { id: ID } });
    });

    it("excluir/editar convênio já oculto responde 404", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue(null);
      await expect(conveniosService.excluirConvenio(ID, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
      await expect(conveniosService.editarConvenio(ID, CLINICA, { nome: "X" })).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.convenio.update).not.toHaveBeenCalled();
    });

    it("a listagem mostra só convênios ativos", async () => {
      prismaMock.convenio.findMany.mockResolvedValue([]);
      await conveniosService.listarConvenios(CLINICA);
      expect(prismaMock.convenio.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { clinicaId: CLINICA, ativo: true } }),
      );
    });
  });

  describe("exame base", () => {
    it("excluir o exame em uso (FK recusa com P2003) só oculta (ativo=false)", async () => {
      prismaMock.exameBase.delete.mockRejectedValue(EM_USO);
      prismaMock.exameBase.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA, isBase: false } as never);

      await examesService.excluirExameBase(ID, CLINICA);

      expect(prismaMock.exameBase.findFirst).toHaveBeenCalledWith({
        where: { id: ID, clinicaId: CLINICA, ativo: true },
      });
      expect(prismaMock.exameBase.update).toHaveBeenCalledWith({ where: { id: ID }, data: { ativo: false } });
      expect(prismaMock.exameBase.delete).toHaveBeenCalledWith({ where: { id: ID } });
    });

    it("exame do catálogo base continua sem poder ser excluído (403)", async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA, isBase: true } as never);
      await expect(examesService.excluirExameBase(ID, CLINICA)).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.exameBase.update).not.toHaveBeenCalled();
    });

    it("a listagem mostra só exames ativos", async () => {
      prismaMock.exameBase.findMany.mockResolvedValue([]);
      await examesService.listarExamesBase(CLINICA, {});
      const args = prismaMock.exameBase.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(args.where).toMatchObject({ clinicaId: CLINICA, ativo: true });
    });

    it("recriar com o código de um exame oculto reativa o registro com os novos dados", async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({
        id: ID,
        clinicaId: CLINICA,
        codigo: "X1",
        ativo: false,
      } as never);
      prismaMock.exameBase.update.mockResolvedValue({ id: ID } as never);

      await examesService.criarExameBase(CLINICA, { codigo: "X1", nome: "Novo nome" } as never);

      expect(prismaMock.exameBase.update).toHaveBeenCalledWith({
        where: { id: ID },
        data: { codigo: "X1", nome: "Novo nome", ativo: true },
      });
      expect(prismaMock.exameBase.create).not.toHaveBeenCalled();
    });

    it("código de exame ativo continua respondendo 409", async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({ id: ID, codigo: "X1", ativo: true } as never);
      await expect(
        examesService.criarExameBase(CLINICA, { codigo: "X1", nome: "Y" } as never),
      ).rejects.toMatchObject({ statusCode: 409 });
    });
  });

  describe("alimento", () => {
    it("excluir o alimento em uso (FK recusa com P2003) só oculta (ativo=false)", async () => {
      prismaMock.alimento.delete.mockRejectedValue(EM_USO);
      prismaMock.alimento.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA } as never);

      await alimentosService.excluir(ID, CLINICA);

      expect(prismaMock.alimento.findFirst).toHaveBeenCalledWith({
        where: { id: ID, clinicaId: CLINICA, ativo: true },
      });
      expect(prismaMock.alimento.update).toHaveBeenCalledWith({ where: { id: ID }, data: { ativo: false } });
      expect(prismaMock.alimento.delete).toHaveBeenCalledWith({ where: { id: ID } });
    });

    it("a busca de alimentos mostra só os ativos", async () => {
      prismaMock.alimento.count.mockResolvedValue(0);
      prismaMock.alimento.findMany.mockResolvedValue([]);
      await alimentosService.pegarAlimentos(CLINICA, "arroz");
      const args = prismaMock.alimento.findMany.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(args.where).toMatchObject({ ativo: true });
      expect((prismaMock.alimento.count.mock.calls[0][0] as { where: unknown }).where).toMatchObject({
        ativo: true,
      });
    });

    describe("edição das medidas caseiras", () => {
      const M_COLHER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const M_XICARA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

      function arrange() {
        prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
          fn(prismaMock)) as never);
        prismaMock.alimento.findFirst.mockResolvedValue({ id: ID, clinicaId: CLINICA } as never);
        prismaMock.medidaCaseira.findMany.mockResolvedValue([
          { id: M_COLHER, nome: "Colher", quantidadeEmGramas: 15 },
          { id: M_XICARA, nome: "Xícara", quantidadeEmGramas: 120 },
        ] as never);
        prismaMock.alimento.update.mockResolvedValue({ id: ID } as never);
      }

      it("nunca apaga medidas: mantém as iguais, cria as novas e oculta as removidas", async () => {
        arrange();

        await alimentosService.atualizar(ID, CLINICA, {
          nome: "Arroz",
          medidasCaseiras: [
            { nome: "Colher", quantidadeEmGramas: 15 },
            { nome: "Concha", quantidadeEmGramas: 80 },
          ],
        });

        expect(prismaMock.medidaCaseira.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { alimentoId: ID, ativo: true } }),
        );
        expect(prismaMock.medidaCaseira.create).toHaveBeenCalledTimes(1);
        expect(prismaMock.medidaCaseira.create).toHaveBeenCalledWith({
          data: { alimentoId: ID, nome: "Concha", quantidadeEmGramas: 80 },
        });
        expect(prismaMock.medidaCaseira.updateMany).toHaveBeenCalledWith({
          where: { id: { in: [M_XICARA] } },
          data: { ativo: false },
        });
        expect(prismaMock.medidaCaseira.delete).not.toHaveBeenCalled();
        expect(prismaMock.medidaCaseira.deleteMany).not.toHaveBeenCalled();
        const update = prismaMock.alimento.update.mock.calls[0][0] as { data: Record<string, unknown> };
        expect(update.data).not.toHaveProperty("medidasCaseiras");
      });

      it("mudar os gramas cria uma medida nova e oculta a antiga (planos antigos não mudam)", async () => {
        arrange();

        await alimentosService.atualizar(ID, CLINICA, {
          nome: "Arroz",
          medidasCaseiras: [
            { nome: "Colher", quantidadeEmGramas: 20 },
            { nome: "Xícara", quantidadeEmGramas: 120 },
          ],
        });

        expect(prismaMock.medidaCaseira.create).toHaveBeenCalledWith({
          data: { alimentoId: ID, nome: "Colher", quantidadeEmGramas: 20 },
        });
        expect(prismaMock.medidaCaseira.updateMany).toHaveBeenCalledWith({
          where: { id: { in: [M_COLHER] } },
          data: { ativo: false },
        });
      });

      it("sem mudança nas medidas não cria nem oculta nada", async () => {
        arrange();
        await alimentosService.atualizar(ID, CLINICA, {
          nome: "Arroz",
          medidasCaseiras: [
            { nome: "Xícara", quantidadeEmGramas: 120 },
            { nome: "Colher", quantidadeEmGramas: 15 },
          ],
        });
        expect(prismaMock.medidaCaseira.create).not.toHaveBeenCalled();
        expect(prismaMock.medidaCaseira.updateMany).not.toHaveBeenCalled();
      });
    });

    it("leitura por id continua achando alimento oculto (planos antigos o referenciam)", async () => {
      prismaMock.alimento.findFirst.mockResolvedValue({ id: ID, ativo: false } as never);
      await alimentosService.pegarAlimentoPorId(ID, CLINICA);
      const args = prismaMock.alimento.findFirst.mock.calls[0][0] as { where: Record<string, unknown> };
      expect(args.where).not.toHaveProperty("ativo");
    });
  });
});

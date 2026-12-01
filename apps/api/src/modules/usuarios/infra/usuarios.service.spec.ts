import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import {
  pegarUsuarios,
  pegarTodosNutricionistas,
  criarUsuario,
  editarUsuario,
  excluirUsuario,
  esqueciSenha,
  alterarSenha,
  obterMeuPerfil,
  atualizarMeuPerfil,
  type AtorGestaoUsuarios,
} from "./usuarios.service";

vi.mock("bcryptjs", () => ({
  default: {
    hash: vi.fn().mockResolvedValue("hashed_password"),
    compare: vi.fn().mockResolvedValue(true),
  },
}));

const CLINICA = "clinica-1";
const USUARIO = "usuario-1";
const ADMIN: AtorGestaoUsuarios = { usuarioId: "admin-1", perfil: "ADMIN" };
const SECRETARIA: AtorGestaoUsuarios = { usuarioId: "sec-1", perfil: "SECRETARIA" };

const chave = { clinicaId_usuarioId: { clinicaId: CLINICA, usuarioId: USUARIO } };

function vinculo(perfil: string, id = USUARIO) {
  return {
    perfil,
    usuario: { id, nome: "Ana", email: "ana@nutri.com", crn: null, criadoEm: new Date("2026-01-01") },
  } as never;
}

/** Formato devolvido pela API antes da refatoração (contrato da tela de usuários). */
const usuarioDaTela = {
  id: USUARIO,
  nome: "Ana",
  email: "ana@nutri.com",
  perfil: "NUTRICIONISTA",
  crn: null,
  criadoEm: new Date("2026-01-01"),
};

const novoUsuario = {
  nome: "Ana",
  email: "ana@nutri.com",
  cpf: "529.982.247-25",
  senha: "segredo123",
  perfil: "NUTRICIONISTA" as const,
  crn: " CRN-3 1 ",
};
const CPF_NORMALIZADO = "52998224725";

/** Simula `usuario.findUnique` respondendo de acordo com a chave buscada (e-mail ou CPF). */
function usuariosExistentes(porChave: { email?: { id: string }; cpf?: { id: string } }) {
  prismaMock.usuario.findUnique.mockImplementation(((args: { where: { email?: string; cpf?: string } }) =>
    Promise.resolve(
      (args.where.email !== undefined ? porChave.email : args.where.cpf !== undefined ? porChave.cpf : undefined) ??
        null,
    )) as never);
}

describe("usuarios.service (contrato atual sobre vínculos ClinicaUsuario)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock)) as never);
  });

  describe("pegarUsuarios", () => {
    it("lista os usuários com vínculo ATIVO na clínica, no mesmo formato de antes", async () => {
      prismaMock.clinicaUsuario.findMany.mockResolvedValue([vinculo("NUTRICIONISTA")]);

      const result = await pegarUsuarios(CLINICA);

      expect(prismaMock.clinicaUsuario.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { clinicaId: CLINICA, status: "ATIVO" } }),
      );
      expect(result).toEqual([usuarioDaTela]);
    });
  });

  describe("pegarTodosNutricionistas", () => {
    it("lista apenas vínculos ATIVOS com perfil clínico da clínica informada", async () => {
      prismaMock.clinicaUsuario.findMany.mockResolvedValue([
        { perfil: "NUTRICIONISTA", usuario: { id: "n-1", nome: "Maria", crn: "CRN" } },
      ] as never);

      const result = await pegarTodosNutricionistas(CLINICA);

      expect(prismaMock.clinicaUsuario.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clinicaId: CLINICA, status: "ATIVO", perfil: { in: ["NUTRICIONISTA", "ADMIN"] } },
        }),
      );
      expect(result).toEqual([{ id: "n-1", nome: "Maria", perfil: "NUTRICIONISTA", crn: "CRN" }]);
    });
  });

  describe("criarUsuario", () => {
    beforeEach(() => {
      prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
    });

    it("bloqueia novos usuários em clínica AUTONOMO (regra existente)", async () => {
      prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "AUTONOMO" } as never);
      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
    });

    it("cria a identidade global com o CPF normalizado (somente dígitos) e vínculo ATIVO", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("NUTRICIONISTA"));

      const result = await criarUsuario(CLINICA, novoUsuario, ADMIN);

      expect(prismaMock.clinicaUsuario.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            perfil: "NUTRICIONISTA",
            status: "ATIVO",
            clinica: { connect: { id: CLINICA } },
            usuario: {
              create: {
                nome: "Ana",
                email: "ana@nutri.com",
                cpf: CPF_NORMALIZADO,
                senha: "hashed_password",
                crn: "CRN-3 1",
              },
            },
          },
        }),
      );
      expect(result).toEqual(usuarioDaTela);
    });

    it("verifica a unicidade do CPF entre usuários pelo valor normalizado", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("NUTRICIONISTA"));

      await criarUsuario(CLINICA, novoUsuario, ADMIN);

      expect(prismaMock.usuario.findUnique).toHaveBeenCalledWith({
        where: { cpf: CPF_NORMALIZADO },
        select: { id: true },
      });
    });

    it("CPF já cadastrado em outro usuário responde 409 'CPF já cadastrado' sem gravar", async () => {
      usuariosExistentes({ cpf: { id: "outro-usuario" } });

      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toThrow(
        new AppError("CPF já cadastrado", 409),
      );
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
    });

    it("o mesmo CPF de um paciente não impede o cadastro do usuário (unicidade independente)", async () => {
      // Nenhum usuário com este CPF; a tabela de pacientes não participa da verificação.
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.paciente.findUnique.mockResolvedValue({ id: "paciente-mesmo-cpf", cpf: CPF_NORMALIZADO } as never);
      prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("NUTRICIONISTA"));

      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).resolves.toEqual(usuarioDaTela);
      expect(prismaMock.paciente.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.paciente.findFirst).not.toHaveBeenCalled();
    });

    it("e-mail já cadastrado continua respondendo 409 'E-mail já cadastrado'", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue({ id: "existente" } as never);
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);

      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toThrow(
        new AppError("E-mail já cadastrado", 409),
      );
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
    });

    it("recadastrar usuário excluído desta clínica reativa o vínculo (sem duplicar a identidade)", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue({ id: USUARIO } as never);
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(0);
      prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("NUTRICIONISTA"));

      const result = await criarUsuario(CLINICA, novoUsuario, ADMIN);

      expect(prismaMock.clinicaUsuario.count).toHaveBeenCalledWith({
        where: { usuarioId: USUARIO, clinicaId: { not: CLINICA } },
      });
      expect(prismaMock.usuario.update).toHaveBeenCalledWith({
        where: { id: USUARIO },
        data: {
          nome: "Ana",
          email: "ana@nutri.com",
          cpf: CPF_NORMALIZADO,
          senha: "hashed_password",
          crn: "CRN-3 1",
        },
      });
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: chave, data: { status: "ATIVO", perfil: "NUTRICIONISTA" } }),
      );
      expect(prismaMock.usuario.create).not.toHaveBeenCalled();
      expect(result).toEqual(usuarioDaTela);
    });

    it("não reativa usuário informando o CPF de outro usuário (409 'CPF já cadastrado')", async () => {
      usuariosExistentes({ email: { id: USUARIO }, cpf: { id: "outro-usuario" } });
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(0);

      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toThrow(
        new AppError("CPF já cadastrado", 409),
      );
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("não reativa nem altera identidade que pertence também a outra clínica (409)", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue({ id: USUARIO } as never);
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(1);

      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("SECRETARIA não pode cadastrar usuário ADMIN (autopromoção)", async () => {
      await expect(
        criarUsuario(CLINICA, { ...novoUsuario, perfil: "ADMIN" }, SECRETARIA),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
    });

    it("SECRETARIA continua podendo cadastrar NUTRICIONISTA/SECRETARIA", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("NUTRICIONISTA"));
      await expect(criarUsuario(CLINICA, novoUsuario, SECRETARIA)).resolves.toEqual(usuarioDaTela);
    });

    it("converte violação de unicidade concorrente em 409", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.clinicaUsuario.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));

      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
    });
  });

  describe("editarUsuario", () => {
    beforeEach(() => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "NUTRICIONISTA", status: "ATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(0);
      prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("SECRETARIA"));
    });

    it("mantém o contrato atual: nome/e-mail/CRN/senha na identidade e perfil no vínculo", async () => {
      await editarUsuario(
        USUARIO,
        CLINICA,
        { nome: "Ana Paula", email: "ana@nutri.com", senha: "nova-senha", perfil: "SECRETARIA", crn: "  " },
        ADMIN,
      );

      expect(prismaMock.usuario.update).toHaveBeenCalledWith({
        where: { id: USUARIO },
        data: { nome: "Ana Paula", email: "ana@nutri.com", crn: null, senha: "hashed_password" },
      });
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: chave, data: { perfil: "SECRETARIA" } }),
      );
    });

    it("senha vazia (formulário de edição) não altera a senha", async () => {
      await editarUsuario(USUARIO, CLINICA, { nome: "Ana", senha: "" }, ADMIN);
      expect(prismaMock.usuario.update).toHaveBeenCalledWith({ where: { id: USUARIO }, data: { nome: "Ana" } });
    });

    it("404 quando o usuário não tem vínculo ATIVO com a clínica", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);
      await expect(editarUsuario(USUARIO, CLINICA, { nome: "X" }, ADMIN)).rejects.toThrow(
        new AppError("Usuário não encontrado", 404),
      );

      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "INATIVO" } as never);
      await expect(editarUsuario(USUARIO, CLINICA, { nome: "X" }, ADMIN)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
    });

    it("não altera dados pessoais de identidade compartilhada com outra clínica (403)", async () => {
      prismaMock.clinicaUsuario.count.mockResolvedValue(1);

      await expect(
        editarUsuario(USUARIO, CLINICA, { email: "outro@nutri.com", senha: "nova-senha" }, ADMIN),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
    });

    it("identidade compartilhada: alterar somente o perfil do vínculo continua permitido", async () => {
      prismaMock.clinicaUsuario.count.mockResolvedValue(1);

      await editarUsuario(USUARIO, CLINICA, { perfil: "SECRETARIA" }, ADMIN);

      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { perfil: "SECRETARIA" } }),
      );
    });

    it("SECRETARIA não promove ninguém a ADMIN nem altera o próprio perfil", async () => {
      await expect(
        editarUsuario(USUARIO, CLINICA, { perfil: "ADMIN" }, SECRETARIA),
      ).rejects.toMatchObject({ statusCode: 403 });

      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "ATIVO" } as never);
      await expect(
        editarUsuario(SECRETARIA.usuarioId, CLINICA, { perfil: "NUTRICIONISTA" }, SECRETARIA),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("SECRETARIA não edita usuário ADMIN", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);
      await expect(
        editarUsuario(USUARIO, CLINICA, { senha: "trocada" }, SECRETARIA),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
    });

    it("SECRETARIA edita os próprios dados reenviando o mesmo perfil (formulário atual)", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "ATIVO" } as never);
      await editarUsuario(SECRETARIA.usuarioId, CLINICA, { nome: "Bia", perfil: "SECRETARIA" }, SECRETARIA);
      expect(prismaMock.usuario.update).toHaveBeenCalledTimes(1);
    });
  });

  describe("excluirUsuario", () => {
    it("encerra o vínculo (INATIVO) sem excluir a identidade global, com a mesma resposta de antes", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "ATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(3);

      const result = await excluirUsuario(USUARIO, CLINICA);

      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({
        where: chave,
        data: { status: "INATIVO" },
      });
      expect(prismaMock.usuario.delete).not.toHaveBeenCalled();
      expect(result).toEqual({ message: "Usuário excluído" });
    });

    it("não exclui o único usuário ativo da clínica", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "NUTRICIONISTA", status: "ATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(1);

      await expect(excluirUsuario(USUARIO, CLINICA)).rejects.toThrow(
        new AppError("Não é possível excluir o único usuário do consultório/clínica.", 400),
      );
      expect(prismaMock.clinicaUsuario.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, status: "ATIVO" } });
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("não exclui o último ADMIN ativo", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockImplementation((async (args: { where: { perfil?: string } }) =>
        args.where.perfil === "ADMIN" ? 1 : 4) as never);

      await expect(excluirUsuario(USUARIO, CLINICA)).rejects.toThrow(
        new AppError("Não é possível excluir o último administrador", 400),
      );
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("404 para usuário já excluído ou sem vínculo com a clínica", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "INATIVO" } as never);
      await expect(excluirUsuario(USUARIO, CLINICA)).rejects.toMatchObject({ statusCode: 404 });

      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);
      await expect(excluirUsuario(USUARIO, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe("esqueciSenha", () => {
    it("deve retornar sucesso se o e-mail existir", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue({ id: USUARIO } as never);

      const result = await esqueciSenha("teste@example.com");

      expect(result.found).toBe(true);
    });

    it("deve lançar erro se o e-mail não existir", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);

      await expect(esqueciSenha("naoexiste@example.com")).rejects.toThrow(
        new AppError("Email não encontrado", 404),
      );
    });
  });

  describe("alterarSenha", () => {
    it("deve alterar a senha com sucesso", async () => {
      prismaMock.usuario.update.mockResolvedValue({ id: USUARIO } as never);

      const result = await alterarSenha("teste@example.com", "nova-senha");

      expect(bcrypt.hash).toHaveBeenCalledWith("nova-senha", 10);
      expect(prismaMock.usuario.update).toHaveBeenCalledWith({
        where: { email: "teste@example.com" },
        data: { senha: "hashed_password" },
      });
      expect(result.senhaAtualizada).toBe(true);
    });
  });

  describe("obterMeuPerfil e atualizarMeuPerfil", () => {
    const meuVinculo = {
      perfil: "NUTRICIONISTA",
      usuario: { id: USUARIO, nome: "Dra. Ana", email: "ana@nutri.com", crn: "CRN-3 9988/P" },
    } as never;

    it("obterMeuPerfil devolve a identidade com o perfil do vínculo na clínica ativa", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(meuVinculo);

      const res = await obterMeuPerfil(USUARIO, CLINICA);

      expect(prismaMock.clinicaUsuario.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: chave }),
      );
      expect(res).toEqual({
        id: USUARIO,
        nome: "Dra. Ana",
        email: "ana@nutri.com",
        crn: "CRN-3 9988/P",
        perfil: "NUTRICIONISTA",
      });
    });

    it("obterMeuPerfil lança 404 sem vínculo com a clínica", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);
      await expect(obterMeuPerfil(USUARIO, CLINICA)).rejects.toThrow(
        new AppError("Usuário não encontrado", 404),
      );
    });

    it("atualizarMeuPerfil altera nome e CRN da própria identidade (CRN vazio vira null)", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(meuVinculo);

      await atualizarMeuPerfil(USUARIO, CLINICA, { nome: "Dra. Ana Paula", crn: "   " });

      expect(prismaMock.usuario.update).toHaveBeenCalledWith({
        where: { id: USUARIO },
        data: { nome: "Dra. Ana Paula", crn: null },
      });
    });
  });
});

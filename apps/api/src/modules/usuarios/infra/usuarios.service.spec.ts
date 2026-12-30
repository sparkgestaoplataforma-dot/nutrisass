import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { enviarEmail, type MensagemEmail } from "@/shared/providers/email";
import { redisSetComValidade } from "@/shared/providers/redis";
import { hashToken } from "@/shared/utils/token";
import { CHAVES_COTA, CODIGOS_ERRO, type Perfil } from "@nutricao/shared";
import { relerPerfilDoAtor } from "@/modules/vinculos/infra/vinculos.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { comoTransacaoTravada } from "@/test/transacao-travada";
import {
  pegarUsuarios,
  pegarTodosNutricionistas,
  criarUsuario,
  editarUsuario,
  excluirUsuario,
  solicitarRedefinicaoSenha,
  redefinirSenhaComToken,
  VALIDADE_REDEFINICAO_MINUTOS,
  obterMeuPerfil,
  atualizarMeuPerfil,
  type AtorGestaoUsuarios,
} from "./usuarios.service";

// Redis em memória (com validade ignorada): o suficiente para SET/NX, GET, DEL e GETDEL.
const { redisMemoria } = vi.hoisted(() => ({ redisMemoria: new Map<string, string>() }));
vi.mock("@/shared/providers/redis", () => ({
  redisGet: vi.fn(async (k: string) => redisMemoria.get(k) ?? null),
  redisDel: vi.fn(async (k: string) => {
    redisMemoria.delete(k);
  }),
  redisGetDel: vi.fn(async (k: string) => {
    const valor = redisMemoria.get(k) ?? null;
    redisMemoria.delete(k);
    return valor;
  }),
  redisSetComValidade: vi.fn(async (k: string, v: string, _s: number, nx = false) => {
    if (nx && redisMemoria.has(k)) return false;
    redisMemoria.set(k, v);
    return true;
  }),
}));

// O perfil do ator é relido do vínculo depois da trava (SAASN-214); a leitura em si é
// testada em vinculos.service.spec.ts e, ponta a ponta, em clinical-authorization.spec.ts.
vi.mock("@/modules/vinculos/infra/vinculos.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/vinculos/infra/vinculos.service")>()),
  relerPerfilDoAtor: vi.fn(),
}));

vi.mock("@/shared/providers/email", () => ({ enviarEmail: vi.fn().mockResolvedValue(true) }));

// A trava de cota em si (limites lidos pelo tx, contagem e 402) é testada em
// assert-quota.spec.ts; aqui importa onde e com o que o service a chama (SAASN-220).
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

vi.mock("bcryptjs", () => ({
  default: {
    hash: vi.fn().mockResolvedValue("hashed_password"),
    compare: vi.fn().mockResolvedValue(true),
  },
}));

const CLINICA = "clinica-1";
const USUARIO = "usuario-1";
const ADMIN: AtorGestaoUsuarios = { usuarioId: "admin-1" };
const SECRETARIA: AtorGestaoUsuarios = { usuarioId: "sec-1" };
const PROPRIETARIO: AtorGestaoUsuarios = { usuarioId: "dono-1" };
/** Perfil do vínculo de cada ator na clínica, como o banco devolve depois da trava. */
const perfilNaClinica = new Map<string, Perfil>();
function perfisPadraoDosAtores() {
  perfilNaClinica.clear();
  perfilNaClinica.set(ADMIN.usuarioId, "ADMIN");
  perfilNaClinica.set(SECRETARIA.usuarioId, "SECRETARIA");
  perfilNaClinica.set(PROPRIETARIO.usuarioId, "PROPRIETARIO");
}

/** A linha da clínica foi bloqueada (`comTravaDaClinica`) antes de o vínculo ser lido. */
function clinicaBloqueadaAntesDaLeitura() {
  expect(prismaMock.$queryRaw).toHaveBeenCalled();
  expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
    prismaMock.clinicaUsuario.findUnique.mock.invocationCallOrder[0],
  );
}

const chave = { clinicaId_usuarioId: { clinicaId: CLINICA, usuarioId: USUARIO } };
/** Exclusão = inativação MANUAL com data (SAASN-205); a reativação limpa os dois campos. */
const INATIVACAO_MANUAL = { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: expect.any(Date) };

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
/** Nome, e-mail e CRN atuais do alvo da edição (o formulário reenvia os três sempre). */
const IDENTIDADE_ATUAL = { nome: "Ana", email: "ana@nutri.com", crn: null };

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
    perfisPadraoDosAtores();
    // Por padrão a cota tem saldo; os testes de limite trocam pela rejeição 402.
    vi.mocked(assertQuota).mockReset().mockResolvedValue(undefined);
    vi.mocked(relerPerfilDoAtor).mockImplementation(async (_tx, _clinicaId, usuarioId) => {
      const perfil = perfilNaClinica.get(usuarioId);
      if (!perfil) throw new AppError("Sem acesso a esta clínica", 403);
      return perfil;
    });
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
    it("lista apenas vínculos ATIVOS com perfil clínico da clínica informada, incluindo o PROPRIETARIO", async () => {
      prismaMock.clinicaUsuario.findMany.mockResolvedValue([
        { perfil: "NUTRICIONISTA", usuario: { id: "n-1", nome: "Maria", crn: "CRN" } },
      ] as never);

      const result = await pegarTodosNutricionistas(CLINICA);

      expect(prismaMock.clinicaUsuario.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            clinicaId: CLINICA,
            status: "ATIVO",
            perfil: { in: ["PROPRIETARIO", "ADMIN", "NUTRICIONISTA"] },
          },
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

    it("recadastrar usuário excluído desta clínica reativa SOMENTE o vínculo e o perfil (identidade intacta)", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue({ id: USUARIO } as never);
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(0);
      prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("NUTRICIONISTA"));

      const result = await criarUsuario(CLINICA, novoUsuario, ADMIN);

      expect(prismaMock.clinicaUsuario.count).toHaveBeenCalledWith({
        where: { usuarioId: USUARIO, clinicaId: { not: CLINICA } },
      });
      // Nome, e-mail, CPF e senha da identidade global nunca são sobrescritos.
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: chave, data: { status: "ATIVO", perfil: "NUTRICIONISTA", motivoInativacao: null, inativadoEm: null } }),
      );
      // Somente o vínculo DESTA clínica é alterado: os demais vínculos do usuário ficam intactos.
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledOnce();
      expect(prismaMock.clinicaUsuario.updateMany).not.toHaveBeenCalled();
      expect(prismaMock.usuario.create).not.toHaveBeenCalled();
      expect(result).toEqual(usuarioDaTela);
    });

    it("reativação não redefine a senha nem usa o CPF informado (mesmo que seja de outro usuário)", async () => {
      usuariosExistentes({ email: { id: USUARIO }, cpf: { id: "outro-usuario" } });
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(0);
      prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("NUTRICIONISTA"));

      await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).resolves.toEqual(usuarioDaTela);
      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update.mock.calls[0][0].data).toEqual({ status: "ATIVO", perfil: "NUTRICIONISTA", motivoInativacao: null, inativadoEm: null });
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

    it("SECRETARIA não cadastra NUTRICIONISTA: perfil clínico dá acesso a prontuário (SAASN-175)", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      await expect(criarUsuario(CLINICA, novoUsuario, SECRETARIA)).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
    });

    it("SECRETARIA não reativa vínculo como NUTRICIONISTA (SAASN-175)", async () => {
      usuariosExistentes({ email: { id: USUARIO } });
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(0);

      await expect(criarUsuario(CLINICA, novoUsuario, SECRETARIA)).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("ninguém cadastra um usuário como PROPRIETARIO: o perfil só nasce no onboarding, na criação de clínica e na transferência (403)", async () => {
      await expect(
        criarUsuario(CLINICA, { ...novoUsuario, perfil: "PROPRIETARIO" as never }, PROPRIETARIO),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    describe("concorrência com a troca de modo da clínica (review do PR #37)", () => {
      it("deve bloquear a clínica antes de ler o modo e criar o vínculo na mesma transação", async () => {
        prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
        prismaMock.usuario.findUnique.mockResolvedValue(null);
        prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("NUTRICIONISTA"));

        await criarUsuario(CLINICA, novoUsuario, ADMIN);

        expect(prismaMock.$transaction).toHaveBeenCalledOnce();
        const lock = prismaMock.$queryRaw.mock.invocationCallOrder[0];
        expect(lock).toBeLessThan(prismaMock.clinica.findUnique.mock.invocationCallOrder[0]);
        expect(prismaMock.clinica.findUnique.mock.invocationCallOrder[0]).toBeLessThan(
          prismaMock.clinicaUsuario.create.mock.invocationCallOrder[0],
        );
      });

      it("deve recusar a reativação (400) quando a clínica já estiver AUTONOMO ao obter a trava", async () => {
        prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "AUTONOMO" } as never);
        usuariosExistentes({ email: { id: USUARIO } });
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);

        await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({ statusCode: 400 });

        expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
      });
    });

    it("SECRETARIA cadastra outra SECRETARIA", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("SECRETARIA"));
      await expect(
        criarUsuario(CLINICA, { ...novoUsuario, perfil: "SECRETARIA", crn: undefined }, SECRETARIA),
      ).resolves.toMatchObject({ id: USUARIO, perfil: "SECRETARIA" });
    });

    describe("matriz de permissões (SAASN-201)", () => {
      it("deve retornar 403 quando ADMIN conceder o perfil ADMIN, checado com a clínica bloqueada", async () => {
        prismaMock.usuario.findUnique.mockResolvedValue(null);
        await expect(criarUsuario(CLINICA, { ...novoUsuario, perfil: "ADMIN" }, ADMIN)).rejects.toThrow(
          new AppError("Sem permissão para conceder ou alterar este perfil", 403),
        );
        expect(prismaMock.$queryRaw).toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
      });

      it.each(["NUTRICIONISTA", "SECRETARIA"] as const)("deve permitir ao ADMIN criar %s", async (perfil) => {
        prismaMock.usuario.findUnique.mockResolvedValue(null);
        prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo(perfil));
        await expect(criarUsuario(CLINICA, { ...novoUsuario, perfil }, ADMIN)).resolves.toMatchObject({ perfil });
      });

      it("deve permitir ao PROPRIETARIO conceder ADMIN", async () => {
        prismaMock.usuario.findUnique.mockResolvedValue(null);
        prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("ADMIN"));
        await expect(
          criarUsuario(CLINICA, { ...novoUsuario, perfil: "ADMIN" }, PROPRIETARIO),
        ).resolves.toMatchObject({ perfil: "ADMIN" });
      });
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
      // Identidade atual do alvo, relida dentro da transação (SAASN-213).
      prismaMock.usuario.findUnique.mockResolvedValue(IDENTIDADE_ATUAL as never);
    });

    it("mantém o contrato atual: nome/e-mail/CRN/senha na identidade e perfil no vínculo", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue({ ...IDENTIDADE_ATUAL, crn: "CRN-3" } as never);
      await editarUsuario(
        USUARIO,
        CLINICA,
        { nome: "Ana Paula", email: "ana.paula@nutri.com", senha: "nova-senha", perfil: "SECRETARIA", crn: "  " },
        ADMIN,
      );

      expect(prismaMock.usuario.update).toHaveBeenCalledWith({
        where: { id: USUARIO },
        data: { nome: "Ana Paula", email: "ana.paula@nutri.com", crn: null, senha: "hashed_password" },
      });
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: chave, data: { perfil: "SECRETARIA" } }),
      );
    });

    it("senha vazia (formulário de edição) não altera a senha", async () => {
      await editarUsuario(USUARIO, CLINICA, { nome: "Ana Clara", senha: "" }, ADMIN);
      expect(prismaMock.usuario.update).toHaveBeenCalledWith({ where: { id: USUARIO }, data: { nome: "Ana Clara" } });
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

    it("SECRETARIA não promove outra SECRETARIA a NUTRICIONISTA (SAASN-175)", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "ATIVO" } as never);
      await expect(
        editarUsuario(USUARIO, CLINICA, { perfil: "NUTRICIONISTA" }, SECRETARIA),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it.each([{ senha: "trocada" }, { email: "minha@conta.com" }, { nome: "Outro" }, { crn: "CRN-9" }])(
      "SECRETARIA não altera a conta de um NUTRICIONISTA: %o (SAASN-175)",
      async (body) => {
        await expect(editarUsuario(USUARIO, CLINICA, body, SECRETARIA)).rejects.toMatchObject({ statusCode: 403 });
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      },
    );

    it("SECRETARIA edita outra SECRETARIA", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "ATIVO" } as never);
      await editarUsuario(USUARIO, CLINICA, { nome: "Bia", senha: "nova-senha", perfil: "SECRETARIA" }, SECRETARIA);
      expect(prismaMock.usuario.update).toHaveBeenCalledTimes(1);
    });

    describe("matriz de permissões (SAASN-201)", () => {
      it("deve retornar 403 quando ADMIN editar outro ADMIN, checado com a clínica bloqueada", async () => {
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

        await expect(editarUsuario(USUARIO, CLINICA, { nome: "Outro" }, ADMIN)).rejects.toThrow(
          new AppError("Sem permissão para conceder ou alterar este perfil", 403),
        );

        clinicaBloqueadaAntesDaLeitura();
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it("deve retornar 403 quando ADMIN promover alguém a ADMIN", async () => {
        await expect(editarUsuario(USUARIO, CLINICA, { perfil: "ADMIN" }, ADMIN)).rejects.toMatchObject({
          statusCode: 403,
        });
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it("deve permitir ao ADMIN editar NUTRICIONISTA e SECRETARIA", async () => {
        await editarUsuario(USUARIO, CLINICA, { nome: "Ana", perfil: "SECRETARIA" }, ADMIN);
        expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
          expect.objectContaining({ data: { perfil: "SECRETARIA" } }),
        );
      });

      it("deve permitir ao ADMIN editar os próprios dados pessoais, sem trocar o próprio perfil", async () => {
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);
        prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("ADMIN", ADMIN.usuarioId));

        await editarUsuario(ADMIN.usuarioId, CLINICA, { nome: "Gestor", perfil: "ADMIN" }, ADMIN);
        expect(prismaMock.usuario.update).toHaveBeenCalledTimes(1);

        await expect(
          editarUsuario(ADMIN.usuarioId, CLINICA, { perfil: "NUTRICIONISTA" }, ADMIN),
        ).rejects.toMatchObject({ statusCode: 403 });
      });

      it("deve permitir ao PROPRIETARIO rebaixar o último ADMIN, sem contar administradores", async () => {
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

        await editarUsuario(USUARIO, CLINICA, { perfil: "NUTRICIONISTA" }, PROPRIETARIO);

        expect(prismaMock.clinicaUsuario.count).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
          expect.objectContaining({ data: { perfil: "NUTRICIONISTA" } }),
        );
      });
    });

    describe("proprietário da clínica (SAASN-200)", () => {
      beforeEach(() => {
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "PROPRIETARIO", status: "ATIVO" } as never);
      });

      it("deve retornar 403 ao trocar o perfil do PROPRIETARIO (ator ADMIN), checado com a clínica bloqueada", async () => {
        await expect(
          editarUsuario(USUARIO, CLINICA, { perfil: "NUTRICIONISTA" }, ADMIN),
        ).rejects.toThrow(new AppError("O proprietário da clínica não pode ser alterado", 403));

        clinicaBloqueadaAntesDaLeitura();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it("deve retornar 403 quando o ADMIN tentar trocar a senha, o e-mail ou o nome do PROPRIETARIO", async () => {
        await expect(
          editarUsuario(USUARIO, CLINICA, { senha: "tomada", email: "invasor@x.com", nome: "Outro" }, ADMIN),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it("deve retornar 403 quando a SECRETARIA tentar editar o PROPRIETARIO", async () => {
        await expect(editarUsuario(USUARIO, CLINICA, { nome: "Outro" }, SECRETARIA)).rejects.toMatchObject({
          statusCode: 403,
        });
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      });

      it("deve permitir ao PROPRIETARIO editar os próprios dados pessoais sem alterar o perfil", async () => {
        prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("PROPRIETARIO", PROPRIETARIO.usuarioId));

        await editarUsuario(PROPRIETARIO.usuarioId, CLINICA, { nome: "Dona", senha: "nova-senha" }, PROPRIETARIO);

        expect(prismaMock.usuario.update).toHaveBeenCalledWith({
          where: { id: PROPRIETARIO.usuarioId },
          data: { nome: "Dona", senha: "hashed_password" },
        });
        expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(expect.objectContaining({ data: {} }));
      });

      it("deve retornar 403 quando o PROPRIETARIO tentar trocar o próprio perfil (só muda por transferência)", async () => {
        await expect(
          editarUsuario(PROPRIETARIO.usuarioId, CLINICA, { perfil: "ADMIN" }, PROPRIETARIO),
        ).rejects.toThrow(new AppError("O proprietário da clínica não pode ser alterado", 403));
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });
    });

    it("ninguém concede o perfil PROPRIETARIO pela edição de usuário (403)", async () => {
      await expect(
        editarUsuario(USUARIO, CLINICA, { perfil: "PROPRIETARIO" as never }, PROPRIETARIO),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    /**
     * A trava da identidade compartilhada protege nome, e-mail, CRN e senha de quem também
     * pertence a outra clínica. Ela vale só para alteração real feita por outra pessoa: o
     * formulário reenvia os dados atuais e a própria linha é do próprio usuário (SAASN-213).
     */
    describe("identidade compartilhada com outra clínica (SAASN-213)", () => {
      /** Payload do formulário de edição: nome, e-mail e CRN sempre presentes, senha vazia. */
      const formularioSemMudanca = { nome: "Ana", email: "ana@nutri.com", crn: "", senha: "" };

      beforeEach(() => {
        prismaMock.clinicaUsuario.count.mockResolvedValue(1);
      });

      it("deve permitir ao ADMIN salvar a própria linha com identidade compartilhada", async () => {
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);
        prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("ADMIN", ADMIN.usuarioId));

        await editarUsuario(ADMIN.usuarioId, CLINICA, { ...formularioSemMudanca, perfil: "ADMIN" }, ADMIN);
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();

        await editarUsuario(
          ADMIN.usuarioId,
          CLINICA,
          { ...formularioSemMudanca, nome: "Gestor", senha: "nova-senha", perfil: "ADMIN" },
          ADMIN,
        );
        expect(prismaMock.usuario.update).toHaveBeenCalledWith({
          where: { id: ADMIN.usuarioId },
          data: { nome: "Gestor", senha: "hashed_password" },
        });
      });

      it.each([
        ["PROPRIETARIO", PROPRIETARIO, {}],
        ["SECRETARIA", SECRETARIA, { perfil: "SECRETARIA" as const }],
      ])(
        "deve permitir ao %s salvar a própria linha com identidade compartilhada",
        async (perfil, ator, perfilDoFormulario) => {
          prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil, status: "ATIVO" } as never);
          prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo(perfil, ator.usuarioId));

          await editarUsuario(
            ator.usuarioId,
            CLINICA,
            { ...formularioSemMudanca, email: "nova@nutri.com", ...perfilDoFormulario },
            ator,
          );

          expect(prismaMock.usuario.update).toHaveBeenCalledWith({
            where: { id: ator.usuarioId },
            data: { email: "nova@nutri.com" },
          });
        },
      );

      it("deve permitir ao PROPRIETARIO trocar só o perfil de um NUTRICIONISTA com identidade compartilhada", async () => {
        prismaMock.usuario.findUnique.mockResolvedValue({ ...IDENTIDADE_ATUAL, crn: "CRN-3 1" } as never);

        await editarUsuario(
          USUARIO,
          CLINICA,
          { ...formularioSemMudanca, crn: " CRN-3 1 ", perfil: "ADMIN" },
          PROPRIETARIO,
        );

        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
          expect.objectContaining({ where: chave, data: { perfil: "ADMIN" } }),
        );
      });

      it.each([{ nome: "Outra Ana" }, { email: "outra@nutri.com" }, { crn: "CRN-9" }, { senha: "tomada" }])(
        "deve retornar 403 quando alterar nome, e-mail, CRN ou senha de outro usuário com identidade compartilhada: %o",
        async (alteracao) => {
          await expect(
            editarUsuario(USUARIO, CLINICA, { ...formularioSemMudanca, ...alteracao, perfil: "SECRETARIA" }, PROPRIETARIO),
          ).rejects.toThrow(
            new AppError(
              "Os dados pessoais deste usuário são compartilhados com outra clínica e só podem ser alterados por ele mesmo.",
              403,
            ),
          );
          expect(prismaMock.usuario.update).not.toHaveBeenCalled();
          expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
        },
      );

      it("deve continuar retornando 403 quando ADMIN tentar trocar o próprio perfil", async () => {
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

        await expect(
          editarUsuario(ADMIN.usuarioId, CLINICA, { ...formularioSemMudanca, perfil: "NUTRICIONISTA" }, ADMIN),
        ).rejects.toThrow(new AppError("Sem permissão para conceder ou alterar este perfil", 403));
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it("deve ler a identidade atual com a clínica bloqueada", async () => {
        await editarUsuario(USUARIO, CLINICA, { ...formularioSemMudanca, perfil: "SECRETARIA" }, ADMIN);

        expect(prismaMock.usuario.findUnique).toHaveBeenCalledWith({
          where: { id: USUARIO },
          select: { nome: true, email: true, crn: true },
        });
        expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
          prismaMock.usuario.findUnique.mock.invocationCallOrder[0],
        );
      });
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

      const result = await excluirUsuario(USUARIO, CLINICA, ADMIN);

      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({
        where: chave,
        data: INATIVACAO_MANUAL,
      });
      expect(prismaMock.usuario.delete).not.toHaveBeenCalled();
      expect(result).toEqual({ message: "Usuário excluído" });
    });

    it.each(["NUTRICIONISTA", "SECRETARIA"])("deve permitir ao ADMIN excluir %s", async (perfil) => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil, status: "ATIVO" } as never);
      await excluirUsuario(USUARIO, CLINICA, ADMIN);
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({ where: chave, data: INATIVACAO_MANUAL });
    });

    it("deve retornar 403 quando ADMIN excluir outro ADMIN, checado com a clínica bloqueada", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

      await expect(excluirUsuario(USUARIO, CLINICA, ADMIN)).rejects.toThrow(
        new AppError("Sem permissão para conceder ou alterar este perfil", 403),
      );

      clinicaBloqueadaAntesDaLeitura();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("deve retornar 403 quando o ADMIN excluir o próprio vínculo: a exceção do próprio usuário vale só para editar os dados pessoais", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

      await expect(excluirUsuario(ADMIN.usuarioId, CLINICA, ADMIN)).rejects.toThrow(
        new AppError("Sem permissão para conceder ou alterar este perfil", 403),
      );

      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("deve permitir excluir o último ADMIN da clínica (a regra antiga saiu): o proprietário continua", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

      await excluirUsuario(USUARIO, CLINICA, PROPRIETARIO);

      expect(prismaMock.clinicaUsuario.count).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({ where: chave, data: INATIVACAO_MANUAL });
    });

    it.each([
      ["PROPRIETARIO", PROPRIETARIO],
      ["ADMIN", ADMIN],
    ] as const)("deve retornar 403 ao excluir o PROPRIETARIO (ator %s), checado com a clínica bloqueada", async (_nome, ator) => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "PROPRIETARIO", status: "ATIVO" } as never);

      await expect(excluirUsuario(USUARIO, CLINICA, ator)).rejects.toThrow(
        new AppError("O proprietário da clínica não pode ser alterado", 403),
      );

      clinicaBloqueadaAntesDaLeitura();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("404 para usuário já excluído ou sem vínculo com a clínica", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "INATIVO" } as never);
      await expect(excluirUsuario(USUARIO, CLINICA, ADMIN)).rejects.toMatchObject({ statusCode: 404 });

      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);
      await expect(excluirUsuario(USUARIO, CLINICA, ADMIN)).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe("perfil do ator relido depois da trava da clínica (SAASN-214)", () => {
    // O token ainda diz PROPRIETARIO, mas a transferência terminou enquanto a requisição
    // esperava a trava: o vínculo do antigo dono já é ADMIN.
    const ANTIGO_DONO: AtorGestaoUsuarios = { usuarioId: "antigo-dono" };

    beforeEach(() => {
      perfilNaClinica.set(ANTIGO_DONO.usuarioId, "ADMIN");
      prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
      prismaMock.usuario.findUnique.mockResolvedValue(null);
    });

    /** O perfil foi relido pelo tx, com a clínica da sessão, depois de `comTravaDaClinica`. */
    function perfilRelidoDepoisDaTrava(ator: AtorGestaoUsuarios) {
      expect(relerPerfilDoAtor).toHaveBeenCalledWith(prismaMock, CLINICA, ator.usuarioId);
      expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(relerPerfilDoAtor).mock.invocationCallOrder[0],
      );
    }

    it("deve retornar 403 quando o antigo dono, já rebaixado a ADMIN depois da trava, excluir outro ADMIN", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

      await expect(excluirUsuario(USUARIO, CLINICA, ANTIGO_DONO)).rejects.toMatchObject({ statusCode: 403 });

      perfilRelidoDepoisDaTrava(ANTIGO_DONO);
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("deve retornar 403 quando o antigo dono, já rebaixado, conceder ADMIN ou editar outro ADMIN", async () => {
      await expect(
        criarUsuario(CLINICA, { ...novoUsuario, perfil: "ADMIN" }, ANTIGO_DONO),
      ).rejects.toMatchObject({ statusCode: 403 });
      perfilRelidoDepoisDaTrava(ANTIGO_DONO);
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();

      vi.clearAllMocks();
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);
      await expect(editarUsuario(USUARIO, CLINICA, { nome: "Outro" }, ANTIGO_DONO)).rejects.toMatchObject({
        statusCode: 403,
      });
      perfilRelidoDepoisDaTrava(ANTIGO_DONO);

      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "NUTRICIONISTA", status: "ATIVO" } as never);
      await expect(
        editarUsuario(USUARIO, CLINICA, { perfil: "ADMIN" }, ANTIGO_DONO),
      ).rejects.toMatchObject({ statusCode: 403 });

      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it("deve continuar permitindo ao antigo dono, agora ADMIN, gerir NUTRICIONISTA e SECRETARIA", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "ATIVO" } as never);

      await excluirUsuario(USUARIO, CLINICA, ANTIGO_DONO);

      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({ where: chave, data: INATIVACAO_MANUAL });
    });

    it("deve tratar o novo dono, promovido enquanto esperava a trava, como PROPRIETARIO", async () => {
      const NOVO_DONO: AtorGestaoUsuarios = { usuarioId: "novo-dono" };
      perfilNaClinica.set(NOVO_DONO.usuarioId, "PROPRIETARIO");
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

      await excluirUsuario(USUARIO, CLINICA, NOVO_DONO);

      expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({ where: chave, data: INATIVACAO_MANUAL });
    });

    const operacoesDoAtor = (ator: AtorGestaoUsuarios) =>
      [
        ["criar", () => criarUsuario(CLINICA, novoUsuario, ator)],
        ["editar", () => editarUsuario(USUARIO, CLINICA, { nome: "Outro" }, ator)],
        ["excluir", () => excluirUsuario(USUARIO, CLINICA, ator)],
      ] as const;

    it.each(operacoesDoAtor({ usuarioId: "sem-vinculo" }))(
      "deve retornar 403 ao %s quando o ator não tiver vínculo com a clínica depois da trava",
      async (_op, operacao) => {
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "SECRETARIA", status: "ATIVO" } as never);

        await expect(operacao()).rejects.toMatchObject({ statusCode: 403 });

        expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
      },
    );

    it.each(operacoesDoAtor(ANTIGO_DONO))("deve retornar 403 ao %s quando o vínculo do ator estiver INATIVO depois da trava", async (_op, operacao) => {
      // Releitura real: o vínculo do ator foi encerrado enquanto a requisição esperava a trava.
      const { relerPerfilDoAtor: releituraReal } = await vi.importActual<
        typeof import("@/modules/vinculos/infra/vinculos.service")
      >("@/modules/vinculos/infra/vinculos.service");
      vi.mocked(relerPerfilDoAtor).mockImplementation(releituraReal);
      prismaMock.clinicaUsuario.findUnique.mockImplementation((async (args: {
        where: { clinicaId_usuarioId: { usuarioId: string } };
      }) =>
        args.where.clinicaId_usuarioId.usuarioId === ANTIGO_DONO.usuarioId
          ? { perfil: "PROPRIETARIO", status: "INATIVO" }
          : { perfil: "SECRETARIA", status: "ATIVO" }) as never);

      await expect(operacao()).rejects.toMatchObject({ statusCode: 403, codigo: "VINCULO_INATIVO" });

      expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
      expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
    });
  });

  describe("cota de assentos (SAASN-220)", () => {
    const TX = comoTransacaoTravada(prismaMock, CLINICA);
    const cotaEsgotada = () =>
      vi
        .mocked(assertQuota)
        .mockRejectedValue(
          new AppError("O plano da clínica permite até 1 profissional(is) clínico(s).", 402, CODIGOS_ERRO.QUOTA_EXCEEDED),
        );
    const ordem = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0];

    describe("criarUsuario", () => {
      beforeEach(() => {
        prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
        prismaMock.usuario.findUnique.mockResolvedValue(null);
        prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("NUTRICIONISTA"));
      });

      it("deve chamar assertQuota(tx, clinicaId, 'max_profissionais_clinicos') ao criar NUTRICIONISTA", async () => {
        await criarUsuario(CLINICA, novoUsuario, ADMIN);

        expect(assertQuota).toHaveBeenCalledOnce();
        expect(assertQuota).toHaveBeenCalledWith(TX, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS);
      });

      it("deve chamar assertQuota com 'max_secretarias' ao criar SECRETARIA", async () => {
        prismaMock.clinicaUsuario.create.mockResolvedValue(vinculo("SECRETARIA"));

        await criarUsuario(CLINICA, { ...novoUsuario, perfil: "SECRETARIA" }, SECRETARIA);

        expect(assertQuota).toHaveBeenCalledWith(TX, CLINICA, CHAVES_COTA.MAX_SECRETARIAS);
      });

      it("deve retornar 402 QUOTA_EXCEEDED ao criar no limite sem chamar clinicaUsuario.create", async () => {
        cotaEsgotada();

        await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({
          statusCode: 402,
          codigo: "QUOTA_EXCEEDED",
        });
        expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
        expect(prismaMock.usuario.create).not.toHaveBeenCalled();
      });

      it("deve chamar assertQuota depois da checagem do CPF e antes do clinicaUsuario.create", async () => {
        await criarUsuario(CLINICA, novoUsuario, ADMIN);

        const buscaDoCpf = prismaMock.usuario.findUnique.mock.calls.findIndex(
          ([args]) => (args as { where: { cpf?: string } }).where.cpf !== undefined,
        );
        expect(buscaDoCpf).toBeGreaterThanOrEqual(0);
        expect(prismaMock.usuario.findUnique.mock.invocationCallOrder[buscaDoCpf]).toBeLessThan(ordem(vi.mocked(assertQuota)));
        expect(ordem(vi.mocked(assertQuota))).toBeLessThan(ordem(prismaMock.clinicaUsuario.create));
        expect(ordem(prismaMock.$queryRaw)).toBeLessThan(ordem(vi.mocked(assertQuota)));
      });

      describe("reativação de vínculo INATIVO", () => {
        beforeEach(() => {
          prismaMock.usuario.findUnique.mockResolvedValue({ id: USUARIO } as never);
          // Identidade só desta clínica: a reativação é permitida (sem o 409).
          prismaMock.clinicaUsuario.count.mockResolvedValue(0);
          prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("NUTRICIONISTA"));
        });

        it.each(["MANUAL", "DOWNGRADE_PLANO"])(
          "deve retornar 402 ao reativar vínculo INATIVO (MANUAL e DOWNGRADE_PLANO) no limite e manter o vínculo INATIVO (%s)",
          async (motivoInativacao) => {
            prismaMock.clinicaUsuario.findUnique.mockResolvedValue({
              status: "INATIVO",
              perfil: "NUTRICIONISTA",
              motivoInativacao,
            } as never);
            cotaEsgotada();

            await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({
              statusCode: 402,
              codigo: "QUOTA_EXCEEDED",
            });
            expect(assertQuota).toHaveBeenCalledWith(TX, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS);
            expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
            expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
            expect(prismaMock.usuario.update).not.toHaveBeenCalled();
          },
        );

        it("deve checar a categoria do perfil novo na reativação (ex-SECRETARIA recadastrada como NUTRICIONISTA)", async () => {
          prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO", perfil: "SECRETARIA" } as never);

          await criarUsuario(CLINICA, { ...novoUsuario, perfil: "NUTRICIONISTA" }, ADMIN);

          expect(assertQuota).toHaveBeenCalledOnce();
          expect(assertQuota).toHaveBeenCalledWith(TX, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS);
          expect(ordem(vi.mocked(assertQuota))).toBeLessThan(ordem(prismaMock.clinicaUsuario.update));
        });

        it("deve manter o 409 da identidade compartilhada antes da cota", async () => {
          prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
          prismaMock.clinicaUsuario.count.mockResolvedValue(1);

          await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
          expect(assertQuota).not.toHaveBeenCalled();
        });
      });

      it("deve responder 409 para e-mail em uso sem chamar assertQuota", async () => {
        prismaMock.usuario.findUnique.mockResolvedValue({ id: "existente" } as never);
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ status: "ATIVO" } as never);

        await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toThrow(
          new AppError("E-mail já cadastrado", 409),
        );
        expect(assertQuota).not.toHaveBeenCalled();
      });

      it("deve responder 409 (não 402) quando o e-mail é cadastrado por outra requisição enquanto esta espera a trava (revisão do PR #54)", async () => {
        // 1ª leitura (antes da trava): e-mail livre; 2ª (dentro do tx): já gravado pela concorrente.
        let leiturasDoEmail = 0;
        prismaMock.usuario.findUnique.mockImplementation(((args: { where: { email?: string } }) =>
          Promise.resolve(
            args.where.email !== undefined && ++leiturasDoEmail > 1 ? { id: "concorrente" } : null,
          )) as never);
        cotaEsgotada();

        await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toThrow(
          new AppError("E-mail já cadastrado", 409),
        );
        expect(leiturasDoEmail).toBe(2);
        expect(assertQuota).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
      });

      it("deve responder 409 para CPF em uso sem chamar assertQuota", async () => {
        usuariosExistentes({ cpf: { id: "outro-usuario" } });

        await expect(criarUsuario(CLINICA, novoUsuario, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
        expect(assertQuota).not.toHaveBeenCalled();
      });

      it("deve responder 403 (permissão) sem chamar assertQuota", async () => {
        await expect(
          criarUsuario(CLINICA, { ...novoUsuario, perfil: "ADMIN" }, SECRETARIA),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(assertQuota).not.toHaveBeenCalled();
      });
    });

    describe("editarUsuario", () => {
      const alvoCom = (perfil: Perfil) =>
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil, status: "ATIVO" } as never);

      beforeEach(() => {
        prismaMock.clinicaUsuario.count.mockResolvedValue(0);
        prismaMock.clinicaUsuario.update.mockResolvedValue(vinculo("NUTRICIONISTA"));
        prismaMock.usuario.findUnique.mockResolvedValue(IDENTIDADE_ATUAL as never);
      });

      it("deve retornar 402 ao trocar SECRETARIA → NUTRICIONISTA no limite sem alterar perfil nem identidade", async () => {
        alvoCom("SECRETARIA");
        cotaEsgotada();

        await expect(
          editarUsuario(USUARIO, CLINICA, { nome: "Ana Paula", senha: "nova-senha", perfil: "NUTRICIONISTA" }, ADMIN),
        ).rejects.toMatchObject({ statusCode: 402, codigo: "QUOTA_EXCEEDED" });
        expect(assertQuota).toHaveBeenCalledWith(TX, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS);
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it("deve retornar 402 ao trocar NUTRICIONISTA → SECRETARIA no limite de secretárias", async () => {
        alvoCom("NUTRICIONISTA");
        cotaEsgotada();

        await expect(editarUsuario(USUARIO, CLINICA, { perfil: "SECRETARIA" }, ADMIN)).rejects.toMatchObject({
          statusCode: 402,
          codigo: "QUOTA_EXCEEDED",
        });
        expect(assertQuota).toHaveBeenCalledWith(TX, CLINICA, CHAVES_COTA.MAX_SECRETARIAS);
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it.each<[Perfil, "ADMIN" | "NUTRICIONISTA"]>([
        ["ADMIN", "NUTRICIONISTA"],
        ["NUTRICIONISTA", "ADMIN"],
      ])("não deve chamar assertQuota ao trocar ADMIN ↔ NUTRICIONISTA (%s → %s)", async (de, para) => {
        alvoCom(de);

        await editarUsuario(USUARIO, CLINICA, { perfil: para }, PROPRIETARIO);

        expect(assertQuota).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
          expect.objectContaining({ where: chave, data: { perfil: para } }),
        );
      });

      it.each<[string, Record<string, unknown>]>([
        ["sem perfil", { nome: "Ana Clara" }],
        ["com o mesmo perfil", { nome: "Ana Clara", perfil: "NUTRICIONISTA" }],
      ])("não deve chamar assertQuota na edição sem perfil ou com o mesmo perfil (%s)", async (_caso, body) => {
        alvoCom("NUTRICIONISTA");

        await editarUsuario(USUARIO, CLINICA, body, ADMIN);

        expect(assertQuota).not.toHaveBeenCalled();
        expect(prismaMock.usuario.update).toHaveBeenCalledOnce();
      });

      it("deve chamar assertQuota antes da primeira escrita da transação", async () => {
        alvoCom("SECRETARIA");

        await editarUsuario(USUARIO, CLINICA, { nome: "Ana Paula", perfil: "NUTRICIONISTA" }, ADMIN);

        expect(assertQuota).toHaveBeenCalledOnce();
        expect(ordem(prismaMock.$queryRaw)).toBeLessThan(ordem(vi.mocked(assertQuota)));
        expect(ordem(vi.mocked(assertQuota))).toBeLessThan(ordem(prismaMock.usuario.update));
        expect(ordem(vi.mocked(assertQuota))).toBeLessThan(ordem(prismaMock.clinicaUsuario.update));
      });

      it("deve responder 403 (permissão) antes da cota: SECRETARIA não promove SECRETARIA a NUTRICIONISTA", async () => {
        alvoCom("SECRETARIA");

        await expect(
          editarUsuario(USUARIO, CLINICA, { perfil: "NUTRICIONISTA" }, SECRETARIA),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(assertQuota).not.toHaveBeenCalled();
      });

      it("deve responder 409 para e-mail em uso na troca de categoria, antes do 402 e sem gravar (revisão do PR #54)", async () => {
        alvoCom("SECRETARIA");
        prismaMock.usuario.findFirst.mockResolvedValue({ id: "outro-usuario" } as never);
        // No banco real o e-mail duplicado também falharia na escrita (P2002).
        prismaMock.usuario.update.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
        cotaEsgotada();

        await expect(
          editarUsuario(USUARIO, CLINICA, { nome: "Ana", email: "ocupado@nutri.com", perfil: "NUTRICIONISTA" }, ADMIN),
        ).rejects.toThrow(new AppError("E-mail já cadastrado", 409));
        expect(prismaMock.usuario.findFirst).toHaveBeenCalledWith({
          where: { email: "ocupado@nutri.com", id: { not: USUARIO } },
          select: { id: true },
        });
        expect(assertQuota).not.toHaveBeenCalled();
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      });

      it("deve responder 403 da identidade compartilhada antes da cota", async () => {
        alvoCom("SECRETARIA");
        prismaMock.clinicaUsuario.count.mockResolvedValue(1);

        await expect(
          editarUsuario(USUARIO, CLINICA, { nome: "Outro nome", perfil: "NUTRICIONISTA" }, ADMIN),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(assertQuota).not.toHaveBeenCalled();
      });
    });
  });

  describe("recuperação de senha por link enviado ao e-mail", () => {
    const EMAIL = "ana@nutri.com";
    const usuarioExistente = () =>
      prismaMock.usuario.findUnique.mockResolvedValue({ id: USUARIO, nome: "Ana", email: EMAIL } as never);

    const ultimaMensagem = () => vi.mocked(enviarEmail).mock.calls.at(-1)?.[0] as MensagemEmail;
    const tokenDoLink = (m: MensagemEmail) => m.texto.match(/redefinir-senha\/([A-Za-z0-9_-]+)/)?.[1] ?? "";

    beforeEach(() => {
      redisMemoria.clear();
      vi.mocked(enviarEmail).mockResolvedValue(true);
    });

    it("e-mail cadastrado: envia um link de uso único ao próprio usuário, guardando só o hash do token", async () => {
      usuarioExistente();

      await solicitarRedefinicaoSenha(EMAIL);

      expect(enviarEmail).toHaveBeenCalledOnce();
      expect(vi.mocked(enviarEmail).mock.calls[0]![1]).toBe("REDEFINICAO_SENHA");
      const mensagem = ultimaMensagem();
      expect(mensagem.para).toBe(EMAIL);
      expect(mensagem.texto).toContain(`expira em ${VALIDADE_REDEFINICAO_MINUTOS} minutos`);
      expect(mensagem.html).toContain("Criar nova senha");
      const token = tokenDoLink(mensagem);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      // Somente o hash fica armazenado; o token não aparece em nenhuma chave ou valor.
      expect(redisMemoria.get(`redefinir-senha:token:${hashToken(token)}`)).toBe(USUARIO);
      expect(JSON.stringify([...redisMemoria])).not.toContain(token);
      expect(mensagem.chaveIdempotencia).toBe(`redefinir-senha/${hashToken(token)}`);
      expect(vi.mocked(redisSetComValidade).mock.calls.some(([, , segundos]) => segundos === VALIDADE_REDEFINICAO_MINUTOS * 60)).toBe(true);
    });

    it("e-mail não cadastrado: nada é enviado e a função não revela isso (não lança)", async () => {
      prismaMock.usuario.findUnique.mockResolvedValue(null);

      await expect(solicitarRedefinicaoSenha("naoexiste@example.com")).resolves.toBeUndefined();
      expect(enviarEmail).not.toHaveBeenCalled();
    });

    it("pedidos repetidos em sequência geram um único e-mail", async () => {
      usuarioExistente();

      await solicitarRedefinicaoSenha(EMAIL);
      await solicitarRedefinicaoSenha(EMAIL);

      expect(enviarEmail).toHaveBeenCalledOnce();
    });

    it("um novo link invalida o anterior", async () => {
      usuarioExistente();
      await solicitarRedefinicaoSenha(EMAIL);
      const primeiro = tokenDoLink(ultimaMensagem());
      redisMemoria.delete(`redefinir-senha:reenvio:${USUARIO}`); // passou o intervalo de reenvio

      await solicitarRedefinicaoSenha(EMAIL);
      const segundo = tokenDoLink(ultimaMensagem());
      prismaMock.usuario.update.mockResolvedValue({ id: USUARIO } as never);

      await expect(redefinirSenhaComToken(primeiro, "nova-senha")).rejects.toMatchObject({ statusCode: 400 });
      await expect(redefinirSenhaComToken(segundo, "nova-senha")).resolves.toBeUndefined();
    });

    it("falha no envio: nenhum link fica válido e o usuário pode pedir de novo", async () => {
      usuarioExistente();
      vi.mocked(enviarEmail).mockResolvedValueOnce(false);

      await solicitarRedefinicaoSenha(EMAIL);

      expect(redisMemoria.size).toBe(0);
      await solicitarRedefinicaoSenha(EMAIL);
      expect(enviarEmail).toHaveBeenCalledTimes(2);
    });

    it("sem Redis disponível para registrar o token, nenhum e-mail com link inútil é enviado", async () => {
      usuarioExistente();
      vi.mocked(redisSetComValidade)
        .mockResolvedValueOnce(true) // intervalo de reenvio
        .mockResolvedValueOnce(false); // registro do token

      await solicitarRedefinicaoSenha(EMAIL);

      expect(enviarEmail).not.toHaveBeenCalled();
    });

    it("token válido: altera a senha (hash) do usuário do link e é consumido no primeiro uso", async () => {
      usuarioExistente();
      await solicitarRedefinicaoSenha(EMAIL);
      const token = tokenDoLink(ultimaMensagem());
      prismaMock.usuario.update.mockResolvedValue({ id: USUARIO } as never);

      await redefinirSenhaComToken(token, "nova-senha");

      expect(bcrypt.hash).toHaveBeenCalledWith("nova-senha", 10);
      expect(prismaMock.usuario.update).toHaveBeenCalledWith({
        where: { id: USUARIO },
        data: { senha: "hashed_password" },
      });
      // Uso único: o mesmo link não funciona de novo.
      await expect(redefinirSenhaComToken(token, "outra-senha")).rejects.toThrow(
        new AppError("Este link é inválido ou expirou. Solicite uma nova redefinição de senha.", 400),
      );
      expect(prismaMock.usuario.update).toHaveBeenCalledOnce();
    });

    it("token inexistente ou expirado: 400 sem alterar nenhuma senha", async () => {
      await expect(redefinirSenhaComToken("A".repeat(43), "nova-senha")).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.usuario.update).not.toHaveBeenCalled();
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

import { createHash } from "node:crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { enviarEmail, type MensagemEmail } from "@/shared/providers/email";
import {
  MAX_TENTATIVAS_IDENTIDADE,
  criarSolicitacaoCompartilhamento,
  decidirConsentimento,
  enviarSolicitacaoPorEmail,
  gerarToken,
  hashToken,
  identidadeConfere,
  revogarConsentimento,
  situacaoCompartilhamento,
  solicitarCompartilhamento,
  validarPartesAceite,
  validarTokenConsentimento,
  validarTokenRevogacao,
  verificarIdentidadeConsentimento,
} from "./consentimentos.service";

vi.mock("@/shared/providers/email", () => ({ enviarEmail: vi.fn().mockResolvedValue(true) }));

const PACIENTE = "paciente-1";
const CLINICA_D = "clinica-d";
const CLINICA_E = "clinica-e";
const USUARIO = "usuario-1";
const CPF = "52998224725";
const NASCIMENTO = "1990-05-20";
const ORIGEM = { ip: "203.0.113.7", userAgent: "Navegador de teste" };
const CONTEUDO_V1 = "Texto integral do termo v1";

// ---------------------------------------------------------------------------
// Banco simulado COM ESTADO para `aceites_termos`. `updateMany` aplica a condição
// e a escrita de forma atômica (como um UPDATE ... WHERE no Postgres): é isso que
// impede replay e consumo concorrente. Um código que lesse e depois gravasse em duas
// etapas deixaria as duas requisições simultâneas passarem — e os testes falhariam.
// ---------------------------------------------------------------------------
type Status = "PENDENTE" | "ACEITO" | "RECUSADO" | "REVOGADO" | "EXPIRADO";

interface Registro {
  id: string;
  termoId: string;
  pacienteId: string | null;
  clinicaId: string | null;
  usuarioId: string | null;
  clinicaSolicitanteId: string | null;
  solicitadoPorUsuarioId: string | null;
  tokenHash: string;
  expiraEm: Date;
  utilizadoEm: Date | null;
  tokenRevogacaoHash: string | null;
  revogadoEm: Date | null;
  status: Status;
  aceitoEm: Date | null;
  recusadoEm: Date | null;
  versaoTermo: number;
  conteudoTermo: string;
  tentativasFalhas: number;
  ipDecisao: string | null;
  userAgentDecisao: string | null;
  criadoEm: Date;
}

let registros: Registro[] = [];
let sequencia = 0;
let identidade: { cpf: string | null; dataNascimento: Date | null; email: string | null };

type Condicao = unknown;

function casaCampo(valor: unknown, condicao: Condicao): boolean {
  if (condicao === null) return valor === null;
  if (condicao instanceof Date) return valor instanceof Date && valor.getTime() === condicao.getTime();
  if (typeof condicao === "object") {
    const c = condicao as { gt?: Date | number; lt?: Date | number; lte?: Date | number };
    const v = valor instanceof Date ? valor.getTime() : (valor as number);
    const num = (x: Date | number) => (x instanceof Date ? x.getTime() : x);
    if (c.gt !== undefined && !(v > num(c.gt))) return false;
    if (c.lt !== undefined && !(v < num(c.lt))) return false;
    if (c.lte !== undefined && !(v <= num(c.lte))) return false;
    return true;
  }
  return valor === condicao;
}

function casa(registro: Registro, where: Record<string, Condicao> = {}): boolean {
  return Object.entries(where).every(([campo, condicao]) =>
    // Só existe um tipo de termo neste cenário.
    campo === "termo" ? true : casaCampo(registro[campo as keyof Registro], condicao),
  );
}

function aplicar(registro: Registro, data: Record<string, unknown>) {
  for (const [campo, valor] of Object.entries(data)) {
    if (valor && typeof valor === "object" && "increment" in valor) {
      (registro as unknown as Record<string, number>)[campo] += (valor as { increment: number }).increment;
    } else {
      (registro as unknown as Record<string, unknown>)[campo] = valor;
    }
  }
}

function comRelacoes(r: Registro) {
  return {
    ...r,
    termo: { titulo: "Termo de compartilhamento", tipo: "COMPARTILHAMENTO_DE_DADOS_PACIENTE" },
    paciente: r.pacienteId ? { ...identidade } : null,
    clinicaSolicitante: r.clinicaSolicitanteId ? { nome: `Clínica ${r.clinicaSolicitanteId}` } : null,
  };
}

function instalarBancoSimulado() {
  const a = prismaMock.aceiteTermo;
  a.findUnique.mockImplementation((async (args: { where: Record<string, Condicao> }) => {
    const r = registros.find((x) => casa(x, args.where));
    return r ? comRelacoes(r) : null;
  }) as never);
  a.findFirst.mockImplementation((async (args: { where: Record<string, Condicao> }) => {
    const r = [...registros].reverse().find((x) => casa(x, args.where));
    return r ? comRelacoes(r) : null;
  }) as never);
  a.updateMany.mockImplementation((async (args: { where: Record<string, Condicao>; data: Record<string, unknown> }) => {
    // Avalia e grava no mesmo passo síncrono: UPDATE ... WHERE atômico.
    const alvo = registros.filter((x) => casa(x, args.where));
    for (const r of alvo) aplicar(r, args.data);
    return { count: alvo.length };
  }) as never);
  a.create.mockImplementation((async (args: { data: Partial<Registro> }) => {
    const pendenteDoContexto = registros.some(
      (x) =>
        x.status === "PENDENTE" &&
        x.pacienteId === args.data.pacienteId &&
        x.clinicaSolicitanteId === args.data.clinicaSolicitanteId,
    );
    // Índice único parcial `aceites_termos_pendente_key`.
    if (args.data.status === "PENDENTE" && pendenteDoContexto) {
      throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    }
    const novo: Registro = {
      id: `aceite-${++sequencia}`,
      termoId: "termo-v1",
      pacienteId: null,
      clinicaId: null,
      usuarioId: null,
      clinicaSolicitanteId: null,
      solicitadoPorUsuarioId: null,
      tokenHash: "",
      expiraEm: new Date(),
      utilizadoEm: null,
      tokenRevogacaoHash: null,
      revogadoEm: null,
      status: "PENDENTE",
      aceitoEm: null,
      recusadoEm: null,
      versaoTermo: 1,
      conteudoTermo: "",
      tentativasFalhas: 0,
      ipDecisao: null,
      userAgentDecisao: null,
      criadoEm: new Date(Date.now() + sequencia),
      ...args.data,
    };
    registros.push(novo);
    return { id: novo.id };
  }) as never);

  prismaMock.termo.findFirst.mockResolvedValue({ id: "termo-v1", versao: 1, conteudo: CONTEUDO_V1 } as never);
  prismaMock.paciente.findUnique.mockImplementation((async () => ({ email: identidade.email })) as never);
  prismaMock.clinica.findUnique.mockImplementation((async (args: { where: { id: string } }) => ({
    nome: `Clínica ${args.where.id}`,
  })) as never);
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
    fn(prismaMock)) as never);
}

/** Cria uma solicitação PENDENTE da clínica D e devolve o token (como no e-mail). */
async function solicitar(clinica = CLINICA_D): Promise<string> {
  const resultado = await criarSolicitacaoCompartilhamento(prismaMock, {
    pacienteId: PACIENTE,
    clinicaSolicitanteId: clinica,
    solicitadoPorUsuarioId: USUARIO,
  });
  if (resultado.situacao !== "SOLICITADO") throw new Error("solicitação não criada");
  return resultado.token;
}

const identidadeCorreta = { cpf: "529.982.247-25", dataNascimento: NASCIMENTO };

async function comprovanteDe(token: string) {
  return (await verificarIdentidadeConsentimento({ token, ...identidadeCorreta })).comprovante;
}

async function aceitar(token: string) {
  return decidirConsentimento({ token, comprovante: await comprovanteDe(token) }, "ACEITO", ORIGEM);
}

function tokenDoLinkDeRevogacao(link: string): string {
  return link.split("/").at(-1) ?? "";
}

const linkInvalido = { statusCode: 404, message: "Este link é inválido, expirou ou já foi utilizado." };

beforeEach(() => {
  vi.clearAllMocks();
  registros = [];
  sequencia = 0;
  identidade = { cpf: CPF, dataNascimento: new Date(`${NASCIMENTO}T00:00:00Z`), email: "paciente@identidade.com" };
  instalarBancoSimulado();
});

describe("tokens", () => {
  it("token de 256 bits em base64url; só o hash SHA-256 é armazenado", async () => {
    const { token, hash } = gerarToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(gerarToken().token).not.toBe(token);

    const emitido = await solicitar();
    const [registro] = registros;
    expect(registro.tokenHash).toBe(hashToken(emitido));
    expect(JSON.stringify(registros)).not.toContain(emitido);
  });
});

describe("validarPartesAceite (combinações de destinatários)", () => {
  const tipo = "COMPARTILHAMENTO_DE_DADOS_PACIENTE" as const;

  it("termo de compartilhamento: paciente signatário + clínica solicitante", () => {
    expect(() => validarPartesAceite(tipo, { pacienteId: PACIENTE, clinicaSolicitanteId: CLINICA_D })).not.toThrow();
  });

  it.each([
    ["sem paciente", { clinicaSolicitanteId: CLINICA_D }],
    ["sem clínica solicitante", { pacienteId: PACIENTE }],
    ["com clínica signatária", { pacienteId: PACIENTE, clinicaSolicitanteId: CLINICA_D, clinicaId: CLINICA_E }],
    ["com usuário signatário", { pacienteId: PACIENTE, clinicaSolicitanteId: CLINICA_D, usuarioId: USUARIO }],
  ])("recusa combinação inválida: %s", (_caso, partes) => {
    expect(() => validarPartesAceite(tipo, partes)).toThrow();
  });
});

describe("identidadeConfere", () => {
  it("compara CPF (com ou sem máscara) e data de nascimento com a identidade global", () => {
    const paciente = { cpf: CPF, dataNascimento: new Date(`${NASCIMENTO}T00:00:00Z`) };
    expect(identidadeConfere(paciente, identidadeCorreta)).toBe(true);
    expect(identidadeConfere(paciente, { cpf: CPF, dataNascimento: "1990-05-21" })).toBe(false);
    expect(identidadeConfere(paciente, { cpf: "11144477735", dataNascimento: NASCIMENTO })).toBe(false);
  });

  it("identidade sem CPF ou sem nascimento nunca confere", () => {
    expect(identidadeConfere({ cpf: CPF, dataNascimento: null }, identidadeCorreta)).toBe(false);
    expect(identidadeConfere({ cpf: null, dataNascimento: new Date() }, identidadeCorreta)).toBe(false);
  });
});

describe("criarSolicitacaoCompartilhamento", () => {
  it("cria PENDENTE com validade, snapshot do termo e a clínica solicitante", async () => {
    const antes = Date.now();
    await solicitar();

    expect(registros).toHaveLength(1);
    const [r] = registros;
    expect(r).toMatchObject({
      status: "PENDENTE",
      pacienteId: PACIENTE,
      clinicaSolicitanteId: CLINICA_D,
      solicitadoPorUsuarioId: USUARIO,
      versaoTermo: 1,
      conteudoTermo: CONTEUDO_V1,
      utilizadoEm: null,
    });
    // Padrão: 7 dias.
    const horas = (r.expiraEm.getTime() - antes) / 3_600_000;
    expect(horas).toBeGreaterThan(167.9);
    expect(horas).toBeLessThan(168.1);
  });

  it("nova solicitação cancela a pendente anterior do mesmo contexto: só o link mais recente vale", async () => {
    const primeiro = await solicitar();
    const segundo = await solicitar();

    expect(registros.map((r) => r.status)).toEqual(["REVOGADO", "PENDENTE"]);
    expect(registros[0].revogadoEm).toBeInstanceOf(Date);
    await expect(validarTokenConsentimento(primeiro)).rejects.toMatchObject(linkInvalido);
    await expect(validarTokenConsentimento(segundo)).resolves.toEqual({ valido: true });
  });

  it("pendente vencida é marcada como EXPIRADA ao criar outra", async () => {
    await solicitar();
    registros[0].expiraEm = new Date(Date.now() - 1000);

    await solicitar();

    expect(registros.map((r) => r.status)).toEqual(["EXPIRADO", "PENDENTE"]);
  });

  it("duas solicitações simultâneas para o mesmo contexto: a perdedora recebe 409 (índice único parcial)", async () => {
    // A outra transação gravou a PENDENTE entre o cancelamento e o insert desta: o
    // índice único parcial do banco recusa a segunda (P2002), convertida em 409.
    prismaMock.aceiteTermo.create.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );

    await expect(solicitar()).rejects.toMatchObject({ statusCode: 409 });
  });

  it("aceite vigente para a clínica: não cria nada (JA_AUTORIZADO) e não altera o aceite", async () => {
    await aceitar(await solicitar());
    const estado = JSON.stringify(registros);

    const resultado = await criarSolicitacaoCompartilhamento(prismaMock, {
      pacienteId: PACIENTE,
      clinicaSolicitanteId: CLINICA_D,
      solicitadoPorUsuarioId: USUARIO,
    });

    expect(resultado).toEqual({ situacao: "JA_AUTORIZADO" });
    expect(JSON.stringify(registros)).toBe(estado);
  });

  it("sem termo ativo publicado: 503 e nada é criado", async () => {
    prismaMock.termo.findFirst.mockResolvedValue(null);
    await expect(solicitar()).rejects.toMatchObject({ statusCode: 503 });
    expect(registros).toHaveLength(0);
  });
});

describe("enviarSolicitacaoPorEmail", () => {
  it("envia o link pessoal ao e-mail de IDENTIDADE do paciente, com a clínica solicitante e sem dados clínicos", async () => {
    const token = await solicitar();

    const enviado = await enviarSolicitacaoPorEmail({
      aceiteId: registros[0].id,
      pacienteId: PACIENTE,
      clinicaSolicitanteId: CLINICA_D,
      token,
      expiraEm: registros[0].expiraEm,
    });

    expect(enviado).toBe(true);
    expect(vi.mocked(enviarEmail).mock.calls[0]![1]).toBe("CONSENTIMENTO");
    const mensagem = vi.mocked(enviarEmail).mock.calls[0][0] as MensagemEmail;
    expect(mensagem.para).toBe("paciente@identidade.com");
    expect(mensagem.texto).toContain(`/consentimento/${token}`);
    expect(mensagem.texto).toContain(`Clínica ${CLINICA_D}`);
    expect(mensagem.html).toContain(`/consentimento/${token}`);
    expect(mensagem.html).toContain("Ler o termo e decidir");
    // No máximo um e-mail por solicitação, mesmo em retentativas.
    expect(mensagem.chaveIdempotencia).toBe(`consentimento-solicitacao/${registros[0].id}`);
    // Nenhum dado pessoal sensível: nem CPF nem data de nascimento.
    expect(`${mensagem.texto}${mensagem.html}`).not.toContain(CPF);
    expect(`${mensagem.texto}${mensagem.html}`).not.toContain(NASCIMENTO);
    expect(prismaMock.paciente.findUnique).toHaveBeenCalledWith({ where: { id: PACIENTE }, select: { email: true } });
  });

  it("paciente sem e-mail de identidade: nada é enviado (false)", async () => {
    identidade.email = null;
    const token = await solicitar();

    await expect(
      enviarSolicitacaoPorEmail({
        aceiteId: registros[0].id,
        pacienteId: PACIENTE,
        clinicaSolicitanteId: CLINICA_D,
        token,
        expiraEm: new Date(),
      }),
    ).resolves.toBe(false);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it("o nome da clínica é escapado no HTML do e-mail", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ nome: '<script>alert("x")</script>' } as never);
    const token = await solicitar();

    await enviarSolicitacaoPorEmail({
      aceiteId: registros[0].id,
      pacienteId: PACIENTE,
      clinicaSolicitanteId: CLINICA_D,
      token,
      expiraEm: new Date(),
    });

    const mensagem = vi.mocked(enviarEmail).mock.calls[0][0] as MensagemEmail;
    expect(mensagem.html).not.toContain("<script>");
    expect(mensagem.html).toContain("&lt;script&gt;");
  });
});

describe("solicitarCompartilhamento (clínica)", () => {
  it("exige vínculo ATIVO do paciente com a clínica da sessão (404 sem criar nada)", async () => {
    prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

    await expect(solicitarCompartilhamento(PACIENTE, CLINICA_D, USUARIO)).rejects.toMatchObject({ statusCode: 404 });
    expect(registros).toHaveLength(0);
  });

  it("cria a solicitação e envia o e-mail; o token nunca volta para a clínica", async () => {
    prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "ATIVO" } as never);

    const resultado = await solicitarCompartilhamento(PACIENTE, CLINICA_D, USUARIO);

    expect(resultado).toEqual({ situacao: "SOLICITADO", emailEnviado: true });
    expect(registros).toHaveLength(1);
  });

  it("o envio do e-mail não concede consentimento: a solicitação continua PENDENTE", async () => {
    prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "ATIVO" } as never);

    await solicitarCompartilhamento(PACIENTE, CLINICA_D, USUARIO);

    expect(enviarEmail).toHaveBeenCalledOnce();
    expect(registros[0]).toMatchObject({ status: "PENDENTE", aceitoEm: null, utilizadoEm: null });
  });

  it("falha no envio: a solicitação fica PENDENTE (nada é autorizado) e a resposta informa emailEnviado = false", async () => {
    prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "ATIVO" } as never);
    vi.mocked(enviarEmail).mockResolvedValueOnce(false);

    const resultado = await solicitarCompartilhamento(PACIENTE, CLINICA_D, USUARIO);

    expect(resultado).toEqual({ situacao: "SOLICITADO", emailEnviado: false });
    expect(registros[0]).toMatchObject({ status: "PENDENTE", aceitoEm: null });
    // Uma nova solicitação substitui a anterior e gera um novo e-mail (nova chave).
    await solicitarCompartilhamento(PACIENTE, CLINICA_D, USUARIO);
    const chaves = vi.mocked(enviarEmail).mock.calls.map(([m]) => (m as MensagemEmail).chaveIdempotencia);
    expect(new Set(chaves).size).toBe(2);
    expect(registros.map((r) => r.status)).toEqual(["REVOGADO", "PENDENTE"]);
  });
});

describe("situacaoCompartilhamento (para a clínica da sessão)", () => {
  beforeEach(() => {
    prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "ATIVO" } as never);
  });

  it("acompanha o ciclo: não solicitado → pendente → autorizado → revogado", async () => {
    await expect(situacaoCompartilhamento(PACIENTE, CLINICA_D)).resolves.toBe("NAO_SOLICITADO");

    const token = await solicitar();
    await expect(situacaoCompartilhamento(PACIENTE, CLINICA_D)).resolves.toBe("PENDENTE");

    const { linkRevogacao } = await aceitar(token);
    await expect(situacaoCompartilhamento(PACIENTE, CLINICA_D)).resolves.toBe("AUTORIZADO");

    await revogarConsentimento({ token: tokenDoLinkDeRevogacao(linkRevogacao ?? ""), ...identidadeCorreta });
    await expect(situacaoCompartilhamento(PACIENTE, CLINICA_D)).resolves.toBe("REVOGADO");
  });

  it("pendente vencida aparece como EXPIRADO", async () => {
    await solicitar();
    registros[0].expiraEm = new Date(Date.now() - 1000);
    await expect(situacaoCompartilhamento(PACIENTE, CLINICA_D)).resolves.toBe("EXPIRADO");
  });
});

describe("link de decisão (público)", () => {
  it("token válido: responde apenas que é válido (nem clínica, nem paciente, nem termo)", async () => {
    const token = await solicitar();
    await expect(validarTokenConsentimento(token)).resolves.toEqual({ valido: true });
  });

  it("token inexistente: mensagem genérica 404", async () => {
    await expect(validarTokenConsentimento(gerarToken().token)).rejects.toMatchObject(linkInvalido);
  });

  it("token expirado: mensagem genérica 404 e a solicitação passa a EXPIRADO", async () => {
    const token = await solicitar();
    registros[0].expiraEm = new Date(Date.now() - 1000);

    await expect(validarTokenConsentimento(token)).rejects.toMatchObject(linkInvalido);
    await expect(verificarIdentidadeConsentimento({ token, ...identidadeCorreta })).rejects.toMatchObject(linkInvalido);
    expect(registros[0].status).toBe("EXPIRADO");
  });

  it("token revogado (solicitação cancelada) não pode ser utilizado", async () => {
    const token = await solicitar();
    registros[0].status = "REVOGADO";
    registros[0].revogadoEm = new Date();

    await expect(verificarIdentidadeConsentimento({ token, ...identidadeCorreta })).rejects.toMatchObject(linkInvalido);
  });

  it("identidade correta: apresenta o termo EXATO da solicitação (versão e texto preservados) e a clínica solicitante", async () => {
    const token = await solicitar();
    // Uma nova versão publicada depois não altera o texto apresentado nesta solicitação.
    prismaMock.termo.findFirst.mockResolvedValue({ id: "termo-v2", versao: 2, conteudo: "Texto v2" } as never);

    const apresentado = await verificarIdentidadeConsentimento({ token, ...identidadeCorreta });

    expect(apresentado.termo).toEqual({ titulo: "Termo de compartilhamento", conteudo: CONTEUDO_V1, versao: 1 });
    expect(apresentado.clinicaSolicitante).toEqual({ nome: `Clínica ${CLINICA_D}` });
    expect(apresentado.comprovante).toEqual(expect.any(String));
    expect(registros[0].status).toBe("PENDENTE"); // nada é registrado antes da decisão
  });

  it.each([
    ["CPF incorreto", { cpf: "111.444.777-35", dataNascimento: NASCIMENTO }],
    ["data de nascimento incorreta", { cpf: CPF, dataNascimento: "1990-05-21" }],
  ])("%s: 400 sem revelar o termo, e a tentativa é contada", async (_caso, informado) => {
    const token = await solicitar();

    await expect(verificarIdentidadeConsentimento({ token, ...informado })).rejects.toMatchObject({ statusCode: 400 });
    expect(registros[0].tentativasFalhas).toBe(1);
    expect(registros[0].status).toBe("PENDENTE");
  });

  it(`força bruta: após ${MAX_TENTATIVAS_IDENTIDADE} falhas o link é bloqueado, mesmo com os dados corretos`, async () => {
    const token = await solicitar();
    for (let i = 0; i < MAX_TENTATIVAS_IDENTIDADE; i++) {
      await expect(
        verificarIdentidadeConsentimento({ token, cpf: CPF, dataNascimento: "2000-01-01" }),
      ).rejects.toMatchObject({ statusCode: 400 });
    }

    await expect(verificarIdentidadeConsentimento({ token, ...identidadeCorreta })).rejects.toMatchObject(linkInvalido);
    await expect(validarTokenConsentimento(token)).rejects.toMatchObject(linkInvalido);
  });

  it("não é possível decidir sem validar a identidade (sem comprovante válido)", async () => {
    const token = await solicitar();

    await expect(
      decidirConsentimento({ token, comprovante: "comprovante-forjado" }, "ACEITO", ORIGEM),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(registros[0].status).toBe("PENDENTE");
  });

  it("comprovante de OUTRA solicitação não serve para esta", async () => {
    const tokenD = await solicitar(CLINICA_D);
    const tokenE = await solicitar(CLINICA_E);
    const comprovanteE = await comprovanteDe(tokenE);

    await expect(
      decidirConsentimento({ token: tokenD, comprovante: comprovanteE }, "ACEITO", ORIGEM),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(registros.find((r) => r.clinicaSolicitanteId === CLINICA_D)?.status).toBe("PENDENTE");
  });

  it("aceite: registra ACEITO, aceitoEm, uso do token e origem; gera o link de revogação e o envia por e-mail", async () => {
    const token = await solicitar();

    const resposta = await aceitar(token);

    const [r] = registros;
    expect(r.status).toBe("ACEITO");
    expect(r.aceitoEm).toBeInstanceOf(Date);
    expect(r.utilizadoEm).toEqual(r.aceitoEm);
    expect(r.recusadoEm).toBeNull();
    expect(r).toMatchObject({ ipDecisao: ORIGEM.ip, userAgentDecisao: ORIGEM.userAgent, versaoTermo: 1, conteudoTermo: CONTEUDO_V1 });
    expect(resposta.status).toBe("ACEITO");
    const tokenRevogacao = tokenDoLinkDeRevogacao(resposta.linkRevogacao ?? "");
    expect(r.tokenRevogacaoHash).toBe(hashToken(tokenRevogacao));
    expect(tokenRevogacao).not.toBe(token);
    expect(vi.mocked(enviarEmail).mock.calls.at(-1)?.[1]).toBe("REVOGACAO_CONSENTIMENTO");
    const mensagem = vi.mocked(enviarEmail).mock.calls.at(-1)?.[0] as MensagemEmail;
    expect(mensagem.para).toBe("paciente@identidade.com");
    expect(mensagem.texto).toContain(resposta.linkRevogacao);
    expect(mensagem.chaveIdempotencia).toBe(`consentimento-revogacao/${r.id}`);
  });

  it("recusa: registra RECUSADO, recusadoEm e o uso do token; nenhum link de revogação", async () => {
    const token = await solicitar();

    const resposta = await decidirConsentimento({ token, comprovante: await comprovanteDe(token) }, "RECUSADO", ORIGEM);

    expect(resposta).toEqual({ status: "RECUSADO" });
    const [r] = registros;
    expect(r).toMatchObject({ status: "RECUSADO", aceitoEm: null, tokenRevogacaoHash: null });
    expect(r.recusadoEm).toBeInstanceOf(Date);
    expect(r.utilizadoEm).toEqual(r.recusadoEm);
  });

  it("token já utilizado: não pode ser reutilizado e a decisão nunca é sobrescrita", async () => {
    const token = await solicitar();
    const comprovante = await comprovanteDe(token);
    await decidirConsentimento({ token, comprovante }, "ACEITO", ORIGEM);
    const aceitoEm = registros[0].aceitoEm;

    // Replay com o mesmo comprovante (ainda dentro da validade) e tentativa de recusa.
    await expect(decidirConsentimento({ token, comprovante }, "RECUSADO", ORIGEM)).rejects.toMatchObject(linkInvalido);
    await expect(decidirConsentimento({ token, comprovante }, "ACEITO", ORIGEM)).rejects.toMatchObject(linkInvalido);
    await expect(validarTokenConsentimento(token)).rejects.toMatchObject(linkInvalido);
    await expect(verificarIdentidadeConsentimento({ token, ...identidadeCorreta })).rejects.toMatchObject(linkInvalido);

    expect(registros[0]).toMatchObject({ status: "ACEITO", recusadoEm: null });
    expect(registros[0].aceitoEm).toBe(aceitoEm);
  });

  it("requisições simultâneas: exatamente uma decisão é registrada (aceite × recusa)", async () => {
    const token = await solicitar();
    const comprovante = await comprovanteDe(token);

    const resultados = await Promise.allSettled([
      decidirConsentimento({ token, comprovante }, "ACEITO", ORIGEM),
      decidirConsentimento({ token, comprovante }, "RECUSADO", ORIGEM),
      decidirConsentimento({ token, comprovante }, "ACEITO", ORIGEM),
    ]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.filter((r) => r.status === "rejected")).toHaveLength(2);
    const [r] = registros;
    // Estado coerente: uma única decisão, sem datas contraditórias.
    expect([r.aceitoEm, r.recusadoEm].filter(Boolean)).toHaveLength(1);
    expect(r.utilizadoEm).not.toBeNull();
  });

  it("decisão após expirar (com comprovante obtido antes) é recusada", async () => {
    const token = await solicitar();
    const comprovante = await comprovanteDe(token);
    registros[0].expiraEm = new Date(Date.now() - 1);

    await expect(decidirConsentimento({ token, comprovante }, "ACEITO", ORIGEM)).rejects.toMatchObject(linkInvalido);
    expect(registros[0].aceitoEm).toBeNull();
  });
});

describe("revogação pelo paciente", () => {
  async function aceiteComLink() {
    const { linkRevogacao } = await aceitar(await solicitar());
    return tokenDoLinkDeRevogacao(linkRevogacao ?? "");
  }

  it("revoga com o link de revogação + identidade: registra revogadoEm e PRESERVA o registro do aceite", async () => {
    const tokenRevogacao = await aceiteComLink();
    const aceitoEm = registros[0].aceitoEm;

    await expect(validarTokenRevogacao(tokenRevogacao)).resolves.toEqual({
      clinicaSolicitante: { nome: `Clínica ${CLINICA_D}` },
    });
    await expect(revogarConsentimento({ token: tokenRevogacao, ...identidadeCorreta })).resolves.toEqual({
      status: "REVOGADO",
    });

    const [r] = registros;
    expect(r.status).toBe("REVOGADO");
    expect(r.revogadoEm).toBeInstanceOf(Date);
    expect(r.aceitoEm).toBe(aceitoEm);
    expect(r).toMatchObject({ versaoTermo: 1, conteudoTermo: CONTEUDO_V1 });
    expect(registros).toHaveLength(1); // nada é apagado
  });

  it("identidade incorreta: 400, conta a tentativa e não revoga", async () => {
    const tokenRevogacao = await aceiteComLink();

    await expect(
      revogarConsentimento({ token: tokenRevogacao, cpf: CPF, dataNascimento: "2001-01-01" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(registros[0]).toMatchObject({ status: "ACEITO", revogadoEm: null, tentativasFalhas: 1 });
  });

  it("o link de revogação é de uso único e o link de decisão não revoga", async () => {
    const tokenRevogacao = await aceiteComLink();
    await revogarConsentimento({ token: tokenRevogacao, ...identidadeCorreta });

    await expect(revogarConsentimento({ token: tokenRevogacao, ...identidadeCorreta })).rejects.toMatchObject(linkInvalido);
    await expect(validarTokenRevogacao(tokenRevogacao)).rejects.toMatchObject(linkInvalido);
  });

  it("revogações simultâneas: apenas uma é registrada", async () => {
    const tokenRevogacao = await aceiteComLink();

    const resultados = await Promise.allSettled([
      revogarConsentimento({ token: tokenRevogacao, ...identidadeCorreta }),
      revogarConsentimento({ token: tokenRevogacao, ...identidadeCorreta }),
    ]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("depois de revogado, a clínica pode solicitar de novo (novo termo, novo link)", async () => {
    const tokenRevogacao = await aceiteComLink();
    await revogarConsentimento({ token: tokenRevogacao, ...identidadeCorreta });

    const novo = await solicitar();

    expect(registros.map((r) => r.status)).toEqual(["REVOGADO", "PENDENTE"]);
    await expect(validarTokenConsentimento(novo)).resolves.toEqual({ valido: true });
  });
});

import { randomUUID } from "node:crypto";
import { prisma } from "@/shared/providers/prisma";

/**
 * Dados da suíte de integração (SAASN-226). Cada teste cria a própria clínica com ids e
 * e-mails únicos: os testes não dependem de limpeza nem uns dos outros, e o banco é
 * descartável (o `global-setup` só aceita `*_test`).
 */

/** CPF válido e único o bastante para a suíte (dígitos verificadores corretos). */
export function gerarCpf(): string {
  const base = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  const digito = (numeros: number[]) => {
    const soma = numeros.reduce((acc, n, i) => acc + n * (numeros.length + 1 - i), 0);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  const d1 = digito(base);
  const d2 = digito([...base, d1]);
  return [...base, d1, d2].join("");
}

export function emailUnico(prefixo: string): string {
  return `${prefixo}-${randomUUID()}@integracao.test`;
}

/**
 * Clínica no modo CLINICA com o proprietário e assinatura no plano Gratuito do catálogo
 * (migration `planos_e_assinaturas`): 1 profissional clínico (o próprio proprietário) e
 * 1 secretária, nenhuma ocupada.
 */
export async function criarClinicaGratuita() {
  const plano = await prisma.plano.findUniqueOrThrow({ where: { codigo: "GRATUITO" }, select: { id: true } });

  const clinica = await prisma.clinica.create({
    data: {
      nome: `Clínica integração ${randomUUID()}`,
      tipo: "CLINICA",
      assinatura: { create: { planoId: plano.id, precoContratadoCentavos: 0, status: "GRATUITO" } },
    },
    select: { id: true },
  });

  const proprietario = await prisma.usuario.create({
    data: {
      nome: "Proprietário integração",
      email: emailUnico("proprietario"),
      cpf: gerarCpf(),
      senha: "hash-irrelevante",
      vinculos: { create: { clinicaId: clinica.id, perfil: "PROPRIETARIO", status: "ATIVO" } },
    },
    select: { id: true },
  });

  return { clinicaId: clinica.id, proprietarioId: proprietario.id };
}

/** Promessa que o teste resolve quando quiser: controla quem segura a trava e até quando. */
export function sinal() {
  let liberar!: () => void;
  const promessa = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  return { promessa, liberar };
}

/** `true` se a promessa terminar dentro do prazo; `false` se ainda estiver pendente. */
export async function terminaEm(promessa: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const prazo = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promessa.then(() => true as const), prazo]);
  } finally {
    clearTimeout(timer);
  }
}

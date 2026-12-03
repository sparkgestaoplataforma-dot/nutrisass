import type { MensagemEmail } from "@/shared/providers/email";
import { montarEmail } from "@/shared/emails/layout";

/** E-mail de redefinição de senha: link de uso único, sem nenhum dado além do nome. */
export function emailRedefinicaoSenha(dados: {
  para: string;
  nome: string;
  link: string;
  validadeMinutos: number;
  /** Um link gera no máximo um e-mail, mesmo em retentativas. */
  chaveIdempotencia: string;
}): MensagemEmail {
  const { html, texto } = montarEmail({
    previa: "Use o link para criar uma nova senha no NutriSaaS.",
    titulo: "Redefinição de senha",
    paragrafos: [
      `Olá, ${dados.nome}.`,
      "Recebemos uma solicitação para redefinir a senha da sua conta no NutriSaaS. Para criar uma nova senha, acesse a página abaixo.",
    ],
    acao: { texto: "Criar nova senha", url: dados.link },
    validade: `O link é pessoal, de uso único e expira em ${dados.validadeMinutos} minutos.`,
    aviso: "Se você não solicitou a redefinição, ignore este e-mail: sua senha continua a mesma.",
  });

  return {
    para: dados.para,
    assunto: "Redefinição de senha do NutriSaaS",
    texto,
    html,
    chaveIdempotencia: dados.chaveIdempotencia,
  };
}

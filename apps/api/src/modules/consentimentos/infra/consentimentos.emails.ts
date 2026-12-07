import type { MensagemEmail } from "@/shared/providers/email";
import { montarEmail } from "@/shared/emails/layout";

/**
 * Mensagens do fluxo de consentimento. Nenhum dado clínico ou pessoal é incluído:
 * apenas a clínica solicitante e o link. O link leva à página pública, onde o paciente
 * confirma a identidade antes de ver o termo — receber o e-mail não autoriza nada.
 */

function formatarDataHora(data: Date): string {
  return data.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function emailSolicitacaoCompartilhamento(dados: {
  para: string;
  clinicaNome: string;
  link: string;
  expiraEm: Date;
  /** Uma solicitação gera no máximo um e-mail, mesmo em retentativas. */
  chaveIdempotencia: string;
}): MensagemEmail {
  const { html, texto } = montarEmail({
    previa: `${dados.clinicaNome} solicitou acesso ao seu histórico clínico.`,
    titulo: "Autorização de compartilhamento do seu histórico clínico",
    paragrafos: [
      `A clínica ${dados.clinicaNome} solicitou autorização para consultar o seu histórico clínico registrado no NutriSaaS, inclusive os registros feitos por outras clínicas.`,
      "Para ler o termo e decidir se aceita ou recusa, acesse a página abaixo. Você precisará informar seu CPF e sua data de nascimento. Nada é compartilhado sem a sua decisão.",
    ],
    acao: { texto: "Ler o termo e decidir", url: dados.link },
    validade: `O link é pessoal, de uso único e vale até ${formatarDataHora(dados.expiraEm)}.`,
    aviso: "Se você não reconhece esta solicitação, ignore este e-mail: nenhum dado será compartilhado.",
  });

  return {
    para: dados.para,
    assunto: "Autorização de compartilhamento do seu histórico clínico",
    texto,
    html,
    chaveIdempotencia: dados.chaveIdempotencia,
  };
}

export function emailLinkRevogacao(dados: {
  para: string;
  clinicaNome: string;
  link: string;
  chaveIdempotencia: string;
}): MensagemEmail {
  const { html, texto } = montarEmail({
    previa: "Guarde este e-mail: ele contém o link para revogar sua autorização.",
    titulo: "Você autorizou o compartilhamento do seu histórico clínico",
    paragrafos: [
      `Você autorizou a clínica ${dados.clinicaNome} a consultar o seu histórico clínico registrado no NutriSaaS.`,
      "Se quiser revogar essa autorização a qualquer momento, use o link abaixo. A revogação interrompe o acesso imediatamente, sem apagar nenhum registro.",
    ],
    acao: { texto: "Revogar autorização", url: dados.link },
    validade: "Guarde este e-mail: o link de revogação é pessoal e de uso único.",
    aviso: "Se você não reconhece esta autorização, use o link acima para revogá-la.",
  });

  return {
    para: dados.para,
    assunto: "Você autorizou o compartilhamento do seu histórico clínico",
    texto,
    html,
    chaveIdempotencia: dados.chaveIdempotencia,
  };
}

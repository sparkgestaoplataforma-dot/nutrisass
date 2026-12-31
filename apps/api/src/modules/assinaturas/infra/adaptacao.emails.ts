import { CHAVES_COTA } from "@nutricao/shared";
import type { MensagemEmail } from "@/shared/providers/email";
import { montarEmail } from "@/shared/emails/layout";
import type { ExcedentesDeAssento } from "@/modules/assinaturas/infra/adaptacao.service";

/** Mensagens do período de adaptação (SAASN-256). Nenhum nome de paciente nem de colega. */

const quantos = (n: number, singular: string, plural: string) => (n === 0 ? [] : [`${n} ${n === 1 ? singular : plural}`]);

function descreverExcedentes(excedentes: ExcedentesDeAssento): string {
  return [
    ...quantos(excedentes[CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS], "profissional clínico", "profissionais clínicos"),
    ...quantos(excedentes[CHAVES_COTA.MAX_SECRETARIAS], "secretária", "secretárias"),
  ].join(" e ");
}

const emQuantosDias = (dias: number) => (dias <= 0 ? "hoje" : dias === 1 ? "amanhã" : `em ${dias} dias`);

export function emailPeriodoAdaptacao(dados: {
  para: string;
  nome: string;
  clinicaNome: string;
  excedentes: ExcedentesDeAssento;
  fimEm: Date;
  /** Dias até o fim, em Brasília. */
  dias: number;
  link: string;
  /** Cada aviso gera no máximo um e-mail por prazo, mesmo em retentativas. O prazo pode recomeçar. */
  chaveIdempotencia: string;
}): MensagemEmail {
  const dataFinal = dados.fimEm.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const { html, texto } = montarEmail({
    previa: `Escolha até ${dataFinal} quem continua na equipe.`,
    titulo: "Sua equipe está acima do limite do plano",
    paragrafos: [
      `Olá, ${dados.nome}.`,
      `O limite de equipe da clínica ${dados.clinicaNome} diminuiu, e hoje há ${descreverExcedentes(dados.excedentes)} acima dele.`,
      `Todos continuam com acesso até ${dataFinal} (${emQuantosDias(dados.dias)}). Depois dessa data, o acesso de quem entrou por último é retirado, até a equipe caber no limite. O proprietário nunca perde o acesso, e nenhum registro é apagado.`,
      "Para escolher quem sai, abra Configurações > Usuários e exclua os acessos que não vão continuar.",
    ],
    acao: { texto: "Escolher quem continua", url: dados.link },
    aviso: "Você recebeu este e-mail porque é o proprietário da clínica no NutriSaaS.",
  });

  return {
    para: dados.para,
    assunto: `Equipe acima do limite: ajuste até ${dataFinal}`,
    texto,
    html,
    chaveIdempotencia: dados.chaveIdempotencia,
  };
}

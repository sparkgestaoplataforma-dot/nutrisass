/**
 * Layout padrão dos e-mails transacionais do NutriSaaS: HTML responsivo (tabelas e
 * estilos inline, compatíveis com os principais clientes de e-mail) + versão em texto
 * puro. Todo conteúdo dinâmico é escapado — nomes vindos do cadastro não injetam HTML.
 *
 * Os templates de cada módulo (ex.: `consentimentos.emails.ts`, `usuarios.emails.ts`)
 * montam apenas o conteúdo e usam este layout.
 */

const COR_PRIMARIA = '#10b981';
const COR_TEXTO = '#1f2937';
const COR_SECUNDARIA = '#6b7280';

export interface ConteudoEmail {
  /** Texto curto exibido na prévia da caixa de entrada. */
  previa: string;
  titulo: string;
  paragrafos: string[];
  acao: { texto: string; url: string };
  /** Ex.: "Este link é pessoal, de uso único e expira em 30 minutos." */
  validade?: string;
  /** Orientação para quem não reconhece a solicitação. */
  aviso: string;
}

export interface EmailMontado {
  html: string;
  texto: string;
}

export function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function paragrafoHtml(texto: string, cor = COR_TEXTO, tamanho = 15): string {
  return `<p style="margin:0 0 16px;font-size:${tamanho}px;line-height:1.6;color:${cor};">${escaparHtml(texto)}</p>`;
}

export function montarEmail(conteudo: ConteudoEmail): EmailMontado {
  const url = escaparHtml(conteudo.acao.url);

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaparHtml(conteudo.titulo)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escaparHtml(conteudo.previa)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background:${COR_PRIMARIA};padding:20px 28px;">
<span style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:0.2px;">NutriSaaS</span>
</td></tr>
<tr><td style="padding:28px;">
<h1 style="margin:0 0 20px;font-size:20px;line-height:1.4;color:${COR_TEXTO};">${escaparHtml(conteudo.titulo)}</h1>
${conteudo.paragrafos.map((p) => paragrafoHtml(p)).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
<tr><td style="border-radius:8px;background:${COR_PRIMARIA};">
<a href="${url}" target="_blank" rel="noopener" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">${escaparHtml(conteudo.acao.texto)}</a>
</td></tr>
</table>
${conteudo.validade ? paragrafoHtml(conteudo.validade, COR_SECUNDARIA, 13) : ''}
<p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:${COR_SECUNDARIA};">Se o botão não funcionar, copie e cole este endereço no navegador:<br><a href="${url}" style="color:${COR_PRIMARIA};word-break:break-all;">${url}</a></p>
${paragrafoHtml(conteudo.aviso, COR_SECUNDARIA, 13)}
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #e5e7eb;font-size:12px;color:${COR_SECUNDARIA};">
Mensagem automática do NutriSaaS. Não responda a este e-mail.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  const texto = [
    conteudo.titulo,
    '',
    ...conteudo.paragrafos.flatMap((p) => [p, '']),
    `${conteudo.acao.texto}: ${conteudo.acao.url}`,
    '',
    ...(conteudo.validade ? [conteudo.validade, ''] : []),
    conteudo.aviso,
  ].join('\n');

  return { html, texto };
}

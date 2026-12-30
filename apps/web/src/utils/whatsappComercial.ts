/**
 * Link do WhatsApp comercial, usado para contratar até a Fase 4 (decisão D6). O número vem de
 * `VITE_WHATSAPP_COMERCIAL` (só dígitos, com DDI). Sem número devolve `null`, e quem chama
 * esconde o botão. A mensagem não deve levar dado da clínica.
 */
export function linkWhatsappComercial(mensagem: string): string | null {
  const numero = String(import.meta.env.VITE_WHATSAPP_COMERCIAL ?? '').replace(/\D/g, '');
  return numero ? `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}` : null;
}

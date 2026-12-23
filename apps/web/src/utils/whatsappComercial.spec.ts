import { linkWhatsappComercial } from './whatsappComercial';

describe('linkWhatsappComercial (SAASN-237)', () => {
  it('deve montar o wa.me com a mensagem codificada', () => {
    vi.stubEnv('VITE_WHATSAPP_COMERCIAL', '5500000000000');
    expect(linkWhatsappComercial('Olá! Quero contratar o plano Plus.')).toBe(
      'https://wa.me/5500000000000?text=Ol%C3%A1!%20Quero%20contratar%20o%20plano%20Plus.',
    );
    vi.unstubAllEnvs();
  });

  it('deve devolver null sem a variável', () => {
    vi.stubEnv('VITE_WHATSAPP_COMERCIAL', '');
    expect(linkWhatsappComercial('Olá!')).toBe(null);
    vi.unstubAllEnvs();
  });
});

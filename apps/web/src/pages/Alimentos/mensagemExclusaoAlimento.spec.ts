import { mensagemExclusaoAlimento } from './mensagemExclusaoAlimento';

describe('confirmação ao excluir alimento (SAASN-240)', () => {
  it('avisa que o alimento em uso continua ocupando vaga quando há limite', () => {
    expect(mensagemExclusaoAlimento(10)).toContain('continuará ocupando uma vaga');
  });

  it('avisa também enquanto o limite não carregou', () => {
    expect(mensagemExclusaoAlimento(undefined)).toContain('continuará ocupando uma vaga');
  });

  it('não fala de vaga no plano ilimitado', () => {
    expect(mensagemExclusaoAlimento(null)).toBe('Excluir alimento?');
  });
});

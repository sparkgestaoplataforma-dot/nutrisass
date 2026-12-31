import type { AdicionalBackoffice } from '@nutricao/shared';
import { descreverExcedentes } from './descricoesAssinatura';
import { resumirTroca, type EstadoAssinatura, type PrevisaoAssentos } from './resumoAssinatura';
import styles from '../Clinicas.module.scss';

export function TabelaResumo({ antes, depois }: { antes: EstadoAssinatura; depois: EstadoAssinatura }) {
  return (
    <div className={styles.tabelaContainer}>
      <table className={styles.tabela}>
        <thead>
          <tr>
            <th>Resumo</th>
            <th>Antes</th>
            <th>Depois</th>
          </tr>
        </thead>
        <tbody>
          {resumirTroca(antes, depois).map((linha) => (
            <tr key={linha.rotulo} className={linha.mudou ? styles.linhaMudou : styles.linhaIgual}>
              <td>{linha.rotulo}</td>
              <td>{linha.antes}</td>
              <td>{linha.depois}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const QUANDO_SAEM = {
  NA_HORA: 'Com este motivo, o excedente perde o acesso assim que você confirmar.',
  COM_PRAZO: 'A clínica tem até 60 dias para se ajustar, com avisos por e-mail.',
};
const DEPENDE_DO_MOTIVO = 'Por pedido da clínica ou falta de pagamento, o excedente pode perder o acesso na hora.';

/** O que a troca causa além do que foi digitado. */
export function AvisosDaTroca({ retirados, previsao }: { retirados: AdicionalBackoffice[]; previsao: PrevisaoAssentos }) {
  const { excedentes, saida } = previsao;
  if (retirados.length === 0 && excedentes.length === 0) return null;
  return (
    <div className={styles.aviso} role="status">
      <ul>
        {retirados.length > 0 && (
          <li>O plano já inclui, então sai da assinatura: {retirados.map((a) => a.nome).join(', ')}.</li>
        )}
        {excedentes.length > 0 && (
          <li>
            Assentos acima do limite novo: {descreverExcedentes(excedentes)}.{' '}
            {saida ? QUANDO_SAEM[saida] : DEPENDE_DO_MOTIVO}
          </li>
        )}
      </ul>
    </div>
  );
}

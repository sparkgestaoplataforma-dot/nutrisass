import styles from './Clinicas.module.scss';

export function SeloSituacao({ ativa, rotulo }: { ativa: boolean; rotulo: string }) {
  return <span className={ativa ? styles.seloAtivo : styles.seloInativo}>{rotulo}</span>;
}

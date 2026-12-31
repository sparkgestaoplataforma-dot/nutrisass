import styles from './Clinicas.module.scss';

interface Props {
  /** O que não foi atualizado: "a clínica", "as cortesias". */
  oQue: string;
  pendente: boolean;
  onTentar: () => void;
}

/** A releitura falhou com dados na tela: eles ficam, com o aviso, porque uma ação pode ter sido gravada. */
export function AvisoDesatualizado({ oQue, pendente, onTentar }: Props) {
  return (
    <div className={styles.aviso} role="alert">
      <p>Não foi possível atualizar {oQue}. Os dados abaixo podem estar desatualizados.</p>
      <button type="button" className={styles.botao} onClick={onTentar} disabled={pendente}>
        Tentar novamente
      </button>
    </div>
  );
}

import { useEffect, useId, type FormEvent, type ReactNode } from 'react';
import { mensagemErroApi } from '@/services/mensagemErroApi';
import styles from './Clinicas.module.scss';

interface Props {
  titulo: string;
  descricao: string;
  /** Ação que tira algo de alguém: botão vermelho. */
  perigo?: boolean;
  /** Formulário grande demais para a largura padrão. */
  largo?: boolean;
  pendente: boolean;
  erro: unknown;
  /** Falta escolher algo em `children`. */
  bloqueado?: boolean;
  onEnviar: (e: FormEvent) => void;
  onFechar: () => void;
  children: ReactNode;
}

/** Casca dos modais do painel: título, erro da API e botões. Não fecha com o envio em andamento. */
export function ModalFormulario(props: Props) {
  const { titulo, descricao, perigo, largo, pendente, erro, bloqueado, onEnviar, onFechar, children } = props;
  const idTitulo = useId();

  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      if (e.key === 'Escape' && !pendente) onFechar();
    }
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [pendente, onFechar]);

  return (
    <div className={styles.fundoModal}>
      <form
        className={largo ? `${styles.modal} ${styles.modalLargo}` : styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        onSubmit={onEnviar}
        noValidate
      >
        <h2 id={idTitulo}>{titulo}</h2>
        <p>{descricao}</p>
        {children}
        {erro != null && (
          <p className={styles.erroApi} role="alert">
            {mensagemErroApi(erro, 'Não foi possível concluir a ação. Tente novamente.')}
          </p>
        )}
        <div className={styles.acoesModal}>
          <button type="button" className={styles.botao} onClick={onFechar} disabled={pendente}>
            Cancelar
          </button>
          <button
            type="submit"
            className={perigo ? styles.botaoPerigo : styles.botaoPrimario}
            disabled={pendente || bloqueado}
          >
            {pendente ? 'Enviando...' : 'Confirmar'}
          </button>
        </div>
      </form>
    </div>
  );
}
